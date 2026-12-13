import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli/main.ts';
import { packageVersion } from '../../src/version.ts';

const REPO = 'https://github.com/andrewconnell/zonekeeper';

function call(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out, err };
}

describe('run', () => {
  it('prints the bare version for --version and -v', () => {
    for (const flag of ['--version', '-v']) {
      const { code, out, err } = call([flag]);
      expect(code).toBe(0);
      expect(out).toEqual([`${packageVersion()}\n`]);
      expect(err).toEqual([]);
    }
  });

  it('prints name, version, status and repo URL with no arguments', () => {
    const { code, out, err } = call([]);
    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out.join('')).toBe(
      `zonekeeper ${packageVersion()}\n` +
        'Cautious DNS-as-code for Cloudflare. Early pre-release: no commands yet.\n' +
        `${REPO}\n`,
    );
  });

  it('rejects anything else on stderr with exit 1', () => {
    const { code, out, err } = call(['plan']);
    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err.join('')).toBe(
      'zonekeeper: unknown command "plan". This pre-release has no commands yet.\n' +
        `${REPO}\n`,
    );
  });
});
