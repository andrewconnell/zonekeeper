import { formatDiagnostic, githubAnnotation, type Diagnostic } from '../engine/diagnostics.ts';
import { validateZone } from '../engine/validate.ts';
import { loadZoneFile } from '../engine/zone-file.ts';
import { packageVersion } from '../version.ts';

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  env: Record<string, string | undefined>;
}

const REPO = 'https://github.com/andrewconnell/zonekeeper';

// plan, apply and snapshot need credentials and the zones folder, which
// arrive with #3; until then validate is the only command.
export function run(argv: readonly string[], io: Io): number {
  const [first, ...rest] = argv;
  if (first === undefined) {
    io.out(
      `zonekeeper ${packageVersion()}\n` +
        'Cautious DNS-as-code for Cloudflare. Early pre-release.\n\n' +
        'Usage: zonekeeper validate <zone-file>...\n\n' +
        `${REPO}\n`,
    );
    return 0;
  }
  if (first === '--version' || first === '-v') {
    io.out(`${packageVersion()}\n`);
    return 0;
  }
  if (first === 'validate') return validate(rest, io);
  io.err(
    `zonekeeper: unknown command "${first}". This pre-release has only "validate".\n` + `${REPO}\n`,
  );
  return 1;
}

/** Schema and invariants for each file. No network, no credentials. */
function validate(files: readonly string[], io: Io): number {
  if (files.length === 0) {
    io.err('zonekeeper validate: name one or more zone files\n');
    return 1;
  }
  const annotate = io.env.GITHUB_ACTIONS === 'true';
  let failed = false;
  for (const file of files) {
    let diagnostics: Diagnostic[];
    try {
      const loaded = loadZoneFile(file);
      diagnostics = loaded.ok ? validateZone(loaded.zone) : loaded.diagnostics;
    } catch (error) {
      io.err(`zonekeeper: ${(error as Error).message}\n`);
      failed = true;
      continue;
    }
    if (diagnostics.length === 0) {
      io.out(`✔ ${file} is valid\n`);
      continue;
    }
    failed = true;
    for (const diagnostic of diagnostics) {
      io.err(`${formatDiagnostic(diagnostic)}\n`);
      if (annotate) io.out(`${githubAnnotation(diagnostic)}\n`);
    }
  }
  return failed ? 1 : 0;
}
