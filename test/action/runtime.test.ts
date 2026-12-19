import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { actionsRuntime, input } from '../../src/action/runtime.ts';

describe('input', () => {
  it('reads INPUT_ with the name upper-cased and dashes kept, trimmed', () => {
    const env = { 'INPUT_ALLOW-UNREVIEWED': ' true ', INPUT_COMMAND: 'plan' };
    expect(input(env, 'allow-unreviewed')).toBe('true');
    expect(input(env, 'command')).toBe('plan');
    expect(input(env, 'zones')).toBe('');
  });
});

describe('actionsRuntime', () => {
  it('appends the summary and outputs to the files GitHub names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zk-runtime-'));
    const summary = join(dir, 'summary.md');
    const output = join(dir, 'output.txt');
    writeFileSync(summary, '');
    writeFileSync(output, '');
    const rt = actionsRuntime({ GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output });
    rt.summary('# one\n');
    rt.summary('two\n');
    rt.output('fingerprint', 'zk1:abc');
    expect(readFileSync(summary, 'utf8')).toBe('# one\ntwo\n');
    expect(readFileSync(output, 'utf8')).toMatch(/^fingerprint<<(zk_[0-9a-f]+)\nzk1:abc\n\1\n$/);
    expect(rt.cwd).toBe(process.cwd());
    expect(rt.fetch).toBe(globalThis.fetch);
    expect(rt.env.GITHUB_OUTPUT).toBe(output);
  });

  it('reads process.env by default', () => {
    expect(actionsRuntime().env).toBe(process.env);
  });

  it('skips the summary and outputs outside Actions, and logs workflow commands to stdout', () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const rt = actionsRuntime({});
    rt.summary('ignored');
    rt.output('x', 'y');
    rt.log('hello\n');
    rt.error('bad thing');
    expect(out.mock.calls.map((c) => c[0])).toEqual(['hello\n', '::error::bad thing\n']);
    out.mockRestore();
  });
});
