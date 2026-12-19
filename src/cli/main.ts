import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { CloudflareDns, resolveZoneId } from '../engine/cloudflare.ts';
import { credentialEnv, readToken, type TokenMode } from '../engine/credentials.ts';
import { formatDiagnostic, githubAnnotation, type Diagnostic } from '../engine/diagnostics.ts';
import { fromCfDns, importLive } from '../engine/import.ts';
import { promoteText } from '../engine/promote.ts';
import { fingerprint, managedCount } from '../engine/fingerprint.ts';
import { applyPlanned, planZone } from '../engine/reconcile.ts';
import { renderMarkdown } from '../engine/render.ts';
import { hasDrift, type Plan, type ZoneFile } from '../engine/types.ts';
import { validateZone } from '../engine/validate.ts';
import { writeZone } from '../engine/write-zone.ts';
import { parseZoneText } from '../engine/zone-file.ts';
import { loadZones, type ZoneEntry } from '../engine/zones.ts';
import { packageVersion } from '../version.ts';

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** Relative paths (--zones, --out, printed files) resolve against this. */
  cwd: string;
}

const REPO = 'https://github.com/andrewconnell/zonekeeper';

/** Relative to the working directory, unless that would climb out of it. */
function shownPath(io: Io, file: string): string {
  const rel = relative(io.cwd, file);
  return rel.startsWith('..') ? file : rel;
}

const USAGE =
  'Usage:\n' +
  '  zonekeeper validate [zone...]                    schema and zone rules, no network\n' +
  '  zonekeeper plan [zone...] [--json] [--exit-code] live zone against the zone file\n' +
  '  zonekeeper apply [zone...]                       apply managed changes, then re-plan\n' +
  '  zonekeeper snapshot <zone> [--out <path>]        live records as JSON\n' +
  '  zonekeeper import <zone> [--credential <name>]   write a zone file, every record protected\n' +
  '  zonekeeper import <zone> --from-cf-dns <path>    convert a cf-dns zone.yaml, no network\n' +
  '  zonekeeper promote <zone> [--name <n>] [--type <t>]\n' +
  '                                                   hand protected records to Zonekeeper\n' +
  '  zonekeeper init <zone> [--credential <name>]     import, then print the token setup\n' +
  '\n' +
  'Options:\n' +
  '  --zones <dir>        folder of <zone>.yaml files (default: zones)\n' +
  '  --exit-code          plan exits 2 when anything differs\n' +
  '  --expect-no-changes  plan exits 1 when any zone has a managed change\n' +
  '  --expected-fingerprint <f>  apply writes nothing unless the plan has this fingerprint\n' +
  '  --credential <name>  the token pair a new zone file uses (default: default)\n' +
  '\n' +
  'Tokens come from ZONEKEEPER_<CREDENTIAL>_READ (plan, snapshot, import, init) and\n' +
  'ZONEKEEPER_<CREDENTIAL>_EDIT (apply), for the credential each zone file names.\n';

const ZONES = { zones: { type: 'string' } } as const;
const COMMANDS: Record<string, ParseArgsOptionsConfig> = {
  validate: ZONES,
  plan: { ...ZONES, json: { type: 'boolean' }, 'exit-code': { type: 'boolean' }, 'expect-no-changes': { type: 'boolean' } },
  apply: { ...ZONES, 'expected-fingerprint': { type: 'string' } },
  snapshot: { ...ZONES, out: { type: 'string' } },
  import: { ...ZONES, credential: { type: 'string' }, 'from-cf-dns': { type: 'string' } },
  promote: { ...ZONES, name: { type: 'string' }, type: { type: 'string' } },
  init: { ...ZONES, credential: { type: 'string' } },
};

interface Args {
  names: string[];
  values: ReturnType<typeof parseArgs>['values'];
}

export async function run(argv: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) {
    io.out(
      `zonekeeper ${packageVersion()}\n` +
        'Cautious DNS-as-code for Cloudflare. Early pre-release.\n\n' +
        `${USAGE}\n${REPO}\n`,
    );
    return 0;
  }
  if (command === '--version' || command === '-v') {
    io.out(`${packageVersion()}\n`);
    return 0;
  }
  const options = COMMANDS[command];
  if (options === undefined) {
    io.err(`zonekeeper: unknown command "${command}". Run zonekeeper with no arguments for usage.\n`);
    return 1;
  }

  let args: Args;
  try {
    const parsed = parseArgs({ args: [...rest], options, allowPositionals: true, strict: true });
    args = { names: parsed.positionals, values: parsed.values };
  } catch (error) {
    io.err(`zonekeeper ${command}: ${(error as Error).message}\n`);
    return 1;
  }

  if (['snapshot', 'import', 'promote', 'init'].includes(command) && args.names.length !== 1) {
    io.err(`zonekeeper ${command}: name exactly one zone\n`);
    return 1;
  }

  // import and init write a zone file that does not exist yet, so it has none
  // to load and validate first.
  if (command === 'import') return (await importZone(args, io)).code;
  if (command === 'init') {
    const imported = await importZone(args, io);
    if (imported.file !== undefined) printSetup(imported.credential, io);
    return imported.code;
  }

  // Every command validates every zone it touches first, and does
  // nothing at all when any of them is invalid.
  const zones = loadOrReport(args, io);
  if (zones === undefined) return 1;
  if (command === 'validate') {
    for (const { loaded } of zones) io.out(`✔ ${shownPath(io, loaded.file)} is valid\n`);
    return 0;
  }
  if (command === 'promote') return promote(zones[0]!, args, io);

  // Every token is read before the first network call, so a missing
  // secret fails the run before any zone is touched.
  const tokens = tokensFor(zones, command === 'apply' ? 'edit' : 'read', io);
  if (tokens === undefined) return 1;

  let zone = '';
  try {
    if (command === 'snapshot') {
      const [only] = zones;
      zone = only!.zone.zone;
      const api = await connect(only!, tokens[0]!, io);
      const records = await api.listRecords();
      const json = JSON.stringify(records, null, 2);
      const out = args.values.out;
      if (typeof out === 'string') {
        writeFileSync(resolve(io.cwd, out), `${json}\n`, 'utf8');
        io.out(`✔ wrote ${records.length} records to ${out}\n`);
      } else {
        io.out(`${json}\n`);
      }
      return 0;
    }

    if (command === 'plan') {
      const plans: Record<string, Plan> = {};
      for (const [index, entry] of zones.entries()) {
        zone = entry.zone.zone;
        const api = await connect(entry, tokens[index]!, io);
        plans[zone] = await planZone(entry.zone, api);
      }
      if (args.values.json === true) {
        io.out(`${JSON.stringify(plans, null, 2)}\n`);
      } else {
        io.out(Object.entries(plans).map(([name, plan]) => renderMarkdown(plan, name)).join('\n'));
      }
      if (args.values['expect-no-changes'] === true) {
        const changed = Object.entries(plans)
          .map(([name, plan]) => [name, managedCount({ [name]: plan })] as const)
          .filter(([, n]) => n > 0);
        if (changed.length > 0) {
          io.err(`zonekeeper: expected no managed changes, but ${changed.map(([name, n]) => `${name} has ${n}`).join(', ')}\n`);
          return 1;
        }
      }
      return args.values['exit-code'] === true && Object.values(plans).some(hasDrift) ? 2 : 0;
    }

    // apply: plan every zone first, so a bad token, a wrong zone or a
    // fingerprint mismatch stops the run before anything is written; then
    // write exactly those plans, one zone at a time, stopping at the first
    // failure.
    const planned: { entry: ZoneEntry; api: CloudflareDns; plan: Plan }[] = [];
    for (const [index, entry] of zones.entries()) {
      zone = entry.zone.zone;
      const api = await connect(entry, tokens[index]!, io);
      planned.push({ entry, api, plan: await planZone(entry.zone, api) });
    }
    for (const { entry, plan } of planned) io.out(renderMarkdown(plan, entry.zone.zone));
    const expected = args.values['expected-fingerprint'];
    if (typeof expected === 'string') {
      const actual = fingerprint(Object.fromEntries(planned.map(({ entry, plan }) => [entry.zone.zone, plan])));
      if (actual !== expected) {
        io.err(`zonekeeper: the plan's fingerprint is ${actual}, expected ${expected}; nothing was written\n`);
        return 1;
      }
    }
    for (const { entry, api, plan } of planned) {
      zone = entry.zone.zone;
      const result = await applyPlanned(entry.zone, plan, api);
      io.out(
        `✔ ${zone}: created ${result.created}, updated ${result.updated}, deleted ${result.deleted}; post-apply verification clean\n`,
      );
    }
    return 0;
  } catch (error) {
    io.err(`zonekeeper: ${zone}: ${(error as Error).message}\n`);
    return 1;
  }
}

function loadOrReport(args: Args, io: Io): ZoneEntry[] | undefined {
  const dir = resolve(io.cwd, typeof args.values.zones === 'string' ? args.values.zones : 'zones');
  const { zones, diagnostics, errors } = loadZones(dir, args.names);
  for (const message of errors) io.err(`zonekeeper: ${message}\n`);
  reportDiagnostics(diagnostics, io);
  return errors.length > 0 || diagnostics.length > 0 ? undefined : zones;
}

function reportDiagnostics(diagnostics: readonly Diagnostic[], io: Io): void {
  const annotate = io.env.GITHUB_ACTIONS === 'true';
  for (const diagnostic of diagnostics) {
    // paths relative to the working directory, which in Actions is the
    // repo root, so annotations attach to the file in the PR
    const shown = { ...diagnostic, file: shownPath(io, diagnostic.file) };
    io.err(`${formatDiagnostic(shown)}\n`);
    if (annotate) io.out(`${githubAnnotation(shown)}\n`);
  }
}

const CREDENTIAL = /^[a-z][a-z0-9-]*$/;

const records = (n: number) => `${n} record${n === 1 ? '' : 's'}`;

interface Imported {
  code: 0 | 1;
  /** Set whenever a zone file was written, valid or not. */
  file?: string;
  credential: string;
}

/**
 * Write `<zones>/<zone>.yaml` from the live zone (read token only) or
 * from a cf-dns file (offline). Never overwrites. A file that breaks the
 * zone rules is still written, with its problems reported and exit 1:
 * it is the zone as it is.
 */
async function importZone(args: Args, io: Io): Promise<Imported> {
  const zone = args.names[0]!;
  const credential = typeof args.values.credential === 'string' ? args.values.credential : 'default';
  if (!CREDENTIAL.test(credential)) {
    io.err(`zonekeeper: credential "${credential}" must be lowercase letters, digits and -, starting with a letter\n`);
    return { code: 1, credential };
  }
  const dir = resolve(io.cwd, typeof args.values.zones === 'string' ? args.values.zones : 'zones');
  const file = join(dir, `${zone}.yaml`);
  if (existsSync(file)) {
    io.err(`zonekeeper: ${shownPath(io, file)} already exists; import never overwrites a zone file\n`);
    return { code: 1, credential };
  }

  const source = args.values['from-cf-dns'];
  let result: { zone: ZoneFile; skipped: string[] };
  try {
    if (typeof source === 'string') {
      let raw: string;
      try {
        raw = readFileSync(resolve(io.cwd, source), 'utf8');
      } catch {
        throw new Error(`cannot read ${source}`);
      }
      result = { zone: fromCfDns(parseYaml(raw), zone, credential), skipped: [] };
    } else {
      const token = readToken(io.env, credential, 'read');
      const id = await resolveZoneId(zone, undefined, token, io.fetch);
      result = importLive(zone, id, credential, await new CloudflareDns(id, token, io.fetch).listRecords());
    }
  } catch (error) {
    io.err(`zonekeeper: ${zone}: ${(error as Error).message}\n`);
    return { code: 1, credential };
  }

  const text = writeZone(result.zone);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
  io.out(`✔ wrote ${records(result.zone.records.length)} to ${shownPath(io, file)}\n`);
  if (result.skipped.length > 0) {
    io.out(
      `skipped ${records(result.skipped.length)} Zonekeeper can't describe yet: ${result.skipped.join(', ')}\n` +
        '  skipped records stay untouched in Cloudflare and show as undeclared in every plan\n',
    );
  }

  // parsing text this module just wrote cannot fail
  const parsed = parseZoneText(text, file) as Extract<ReturnType<typeof parseZoneText>, { ok: true }>;
  const diagnostics = validateZone(parsed.zone);
  if (diagnostics.length > 0) {
    reportDiagnostics(diagnostics, io);
    io.err(`zonekeeper: ${zone}: the zone breaks the rules above; fix the records in Cloudflare or in the file\n`);
    return { code: 1, file, credential };
  }
  io.out(`Next: review each record's protected reason, then hand records over with zonekeeper promote ${zone}\n`);
  return { code: 0, file, credential };
}

function tokensFor(zones: ZoneEntry[], mode: TokenMode, io: Io): string[] | undefined {
  const tokens: string[] = [];
  let missing = false;
  for (const { zone } of zones) {
    try {
      tokens.push(readToken(io.env, zone.credential, mode));
    } catch (error) {
      io.err(`zonekeeper: ${zone.zone}: ${(error as Error).message}\n`);
      missing = true;
    }
  }
  return missing ? undefined : tokens;
}

async function connect(entry: ZoneEntry, token: string, io: Io): Promise<CloudflareDns> {
  const id = await resolveZoneId(entry.zone.zone, entry.zone.zoneId, token, io.fetch);
  return new CloudflareDns(id, token, io.fetch);
}

/**
 * Hand protected records to Zonekeeper in the zone file, offline. The
 * file was validated on load; the edited text is validated again before
 * it replaces it.
 */
function promote(entry: ZoneEntry, args: Args, io: Io): number {
  const file = entry.loaded.file;
  const shown = shownPath(io, file);
  const selectors = {
    name: typeof args.values.name === 'string' ? args.values.name : undefined,
    type: typeof args.values.type === 'string' ? args.values.type : undefined,
  };
  const { text, flipped } = promoteText(readFileSync(file, 'utf8'), entry.zone.zone, selectors);
  if (flipped.length === 0) {
    if (selectors.name === undefined && selectors.type === undefined) {
      io.out(`nothing to promote in ${shown}: no record still has the import reason\n`);
      return 0;
    }
    io.err(`zonekeeper: ${entry.zone.zone}: no protected record matches the given --name and --type\n`);
    return 1;
  }

  const parsed = parseZoneText(text, file) as Extract<ReturnType<typeof parseZoneText>, { ok: true }>;
  const diagnostics = validateZone(parsed.zone);
  /* v8 ignore next 4 -- reason: no zone rule treats managed and protected
     records differently, so a flip cannot make a valid file invalid; the
     check stays as a guard so a future rule cannot write a broken file */
  if (diagnostics.length > 0) {
    reportDiagnostics(diagnostics, io);
    return 1;
  }
  writeFileSync(file, text, 'utf8');
  for (const { label, value } of flipped) io.out(`  ${label} ${value}\n`);
  io.out(`✔ promoted ${records(flipped.length)} in ${shown}: Zonekeeper now manages ${flipped.length === 1 ? 'it' : 'them'}\n`);
  return 0;
}

/** What to create in Cloudflare and GitHub once the zone file exists. */
function printSetup(credential: string, io: Io): void {
  const read = credentialEnv(credential, 'read');
  const edit = credentialEnv(credential, 'edit');
  io.out(
    '\nNext, create two Cloudflare API tokens (custom tokens, limited to this zone):\n' +
      `  ${read}: Zone → DNS → Read   (plan)\n` +
      `  ${edit}: Zone → DNS → Edit   (apply)\n` +
      '\nStore them as repository secrets:\n' +
      `  gh secret set ${read}\n` +
      `  gh secret set ${edit}\n` +
      '\nThe workflow that plans on pull requests and applies on merge comes with the Zonekeeper GitHub Action.\n',
  );
}
