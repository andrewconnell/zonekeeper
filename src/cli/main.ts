import { packageVersion } from '../version.ts';

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

const REPO = 'https://github.com/andrewconnell/zonekeeper';

// The 0.0.x pre-release only holds the npm name: it reports its
// version and points at the repo. Commands arrive with #2 onwards.
export function run(argv: readonly string[], io: Io): number {
  const [first] = argv;
  if (first === undefined) {
    io.out(
      `zonekeeper ${packageVersion()}\n` +
        'Cautious DNS-as-code for Cloudflare. Early pre-release: no commands yet.\n' +
        `${REPO}\n`,
    );
    return 0;
  }
  if (first === '--version' || first === '-v') {
    io.out(`${packageVersion()}\n`);
    return 0;
  }
  io.err(
    `zonekeeper: unknown command "${first}". This pre-release has no commands yet.\n` +
      `${REPO}\n`,
  );
  return 1;
}
