import { writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { CloudflareDns, resolveZoneId } from '../engine/cloudflare.ts';
import { readToken, type TokenMode } from '../engine/credentials.ts';
import { formatDiagnostic, githubAnnotation } from '../engine/diagnostics.ts';
import { buildPlan } from '../engine/diff.ts';
import { applyAndVerify } from '../engine/reconcile.ts';
import { renderMarkdown } from '../engine/render.ts';
import { hasDrift, type Plan } from '../engine/types.ts';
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
  '\n' +
  'Options:\n' +
  '  --zones <dir>    folder of <zone>.yaml files (default: zones)\n' +
  '  --exit-code      plan exits 2 when anything differs\n' +
  '\n' +
  'Tokens come from ZONEKEEPER_<CREDENTIAL>_READ (plan, snapshot) and\n' +
  'ZONEKEEPER_<CREDENTIAL>_EDIT (apply), for the credential each zone file names.\n';

const ZONES = { zones: { type: 'string' } } as const;
const COMMANDS: Record<string, ParseArgsOptionsConfig> = {
  validate: ZONES,
  plan: { ...ZONES, json: { type: 'boolean' }, 'exit-code': { type: 'boolean' } },
  apply: ZONES,
  snapshot: { ...ZONES, out: { type: 'string' } },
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

  if (command === 'snapshot' && args.names.length !== 1) {
    io.err('zonekeeper snapshot: name exactly one zone\n');
    return 1;
  }

  // Every command validates every zone it touches first, and does
  // nothing at all when any of them is invalid.
  const zones = loadOrReport(args, io);
  if (zones === undefined) return 1;
  if (command === 'validate') {
    for (const { loaded } of zones) io.out(`✔ ${shownPath(io, loaded.file)} is valid\n`);
    return 0;
  }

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
        plans[zone] = buildPlan(entry.zone, await api.listRecords());
      }
      if (args.values.json === true) {
        io.out(`${JSON.stringify(plans, null, 2)}\n`);
      } else {
        io.out(Object.entries(plans).map(([name, plan]) => renderMarkdown(plan, name)).join('\n'));
      }
      return args.values['exit-code'] === true && Object.values(plans).some(hasDrift) ? 2 : 0;
    }

    // apply: one zone at a time, stopping at the first failure so a bad
    // token or a failed verification never rolls on to the next zone.
    for (const [index, entry] of zones.entries()) {
      zone = entry.zone.zone;
      const api = await connect(entry, tokens[index]!, io);
      const { plan, result } = await applyAndVerify(entry.zone, api);
      io.out(renderMarkdown(plan, zone));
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
  const annotate = io.env.GITHUB_ACTIONS === 'true';
  for (const diagnostic of diagnostics) {
    // paths relative to the working directory, which in Actions is the
    // repo root, so annotations attach to the file in the PR
    const shown = { ...diagnostic, file: shownPath(io, diagnostic.file) };
    io.err(`${formatDiagnostic(shown)}\n`);
    if (annotate) io.out(`${githubAnnotation(shown)}\n`);
  }
  return errors.length > 0 || diagnostics.length > 0 ? undefined : zones;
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
