import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli/main.ts';
import { packageVersion } from '../../src/version.ts';

const REPO = 'https://github.com/andrewconnell/zonekeeper';
const fixture = (name: string) => join(import.meta.dirname, '..', 'fixtures', name);

function call(argv: string[], env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { out: (s) => out.push(s), err: (s) => err.push(s), env });
  return { code, out: out.join(''), err: err.join('') };
}

describe('run', () => {
  it('prints the bare version for --version and -v', () => {
    for (const flag of ['--version', '-v']) {
      expect(call([flag])).toEqual({ code: 0, out: `${packageVersion()}\n`, err: '' });
    }
  });

  it('prints name, version, usage and repo URL with no arguments', () => {
    expect(call([])).toEqual({
      code: 0,
      err: '',
      out:
        `zonekeeper ${packageVersion()}\n` +
        'Cautious DNS-as-code for Cloudflare. Early pre-release.\n\n' +
        'Usage: zonekeeper validate <zone-file>...\n\n' +
        `${REPO}\n`,
    });
  });

  it('rejects an unknown command on stderr with exit 1', () => {
    expect(call(['plan'])).toEqual({
      code: 1,
      out: '',
      err:
        'zonekeeper: unknown command "plan". This pre-release has only "validate".\n' +
        `${REPO}\n`,
    });
  });
});

describe('zonekeeper validate', () => {
  it('confirms each valid file and exits 0', () => {
    const file = fixture('valid-zone.yaml');
    expect(call(['validate', file])).toEqual({ code: 0, out: `✔ ${file} is valid\n`, err: '' });
  });

  it('prints each problem as file:line:column and exits 1', () => {
    const file = fixture('invalid-zone.yaml');
    const { code, out, err } = call(['validate', file]);
    expect(code).toBe(1);
    expect(out).toBe('');
    expect(err).toContain(`${file}:2:9: zoneId: must match pattern "^[0-9a-f]{32}$"\n`);
    expect(err).toContain(`${file}:4:5: records[0]: must have required property 'priority'\n`);
  });

  it('reports a YAML syntax error the same way', () => {
    const file = fixture('bad-yaml.yaml');
    const { code, err } = call(['validate', file]);
    expect(code).toBe(1);
    expect(err).toContain(`${file}:5:11: Nested mappings are not allowed in compact mappings\n`);
  });

  it('adds GitHub annotations on stdout when running in Actions', () => {
    const file = fixture('invalid-zone.yaml');
    const { out } = call(['validate', file], { GITHUB_ACTIONS: 'true' });
    expect(out).toContain(`::error file=${file.replaceAll(':', '%3A')},line=2,col=9::zoneId: must match pattern`);
  });

  it('writes no annotations outside Actions', () => {
    const { out } = call(['validate', fixture('invalid-zone.yaml')], { GITHUB_ACTIONS: 'false' });
    expect(out).toBe('');
  });

  it('checks every file and fails if any one fails', () => {
    const good = fixture('valid-zone.yaml');
    const { code, out } = call(['validate', fixture('invalid-zone.yaml'), good]);
    expect(code).toBe(1);
    expect(out).toBe(`✔ ${good} is valid\n`);
  });

  it('reports a file it cannot read and keeps going', () => {
    const missing = fixture('nope.yaml');
    const { code, err } = call(['validate', missing]);
    expect(code).toBe(1);
    expect(err).toBe(`zonekeeper: cannot read zone file at ${missing}\n`);
  });

  it('asks for a file when given none', () => {
    expect(call(['validate'])).toEqual({
      code: 1,
      out: '',
      err: 'zonekeeper validate: name one or more zone files\n',
    });
  });
});
