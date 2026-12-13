import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { packageVersion } from '../../src/version.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('bin', () => {
  it('prints the version when run as a process', () => {
    const r = spawnSync(process.execPath, ['src/cli/bin.ts', '--version'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${packageVersion()}\n`);
  });

  it('validates a zones folder through the real process', () => {
    const r = spawnSync(process.execPath, ['src/cli/bin.ts', 'validate', '--zones', 'test/fixtures/zones'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTIONS: '' },
    });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(
      '✔ test/fixtures/zones/example.com.yaml is valid\n✔ test/fixtures/zones/example.net.yaml is valid\n',
    );
  });

  it('exits 1 on an invalid zones folder', () => {
    const r = spawnSync(process.execPath, ['src/cli/bin.ts', 'validate', '--zones', 'test/fixtures/zones-mixed'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTIONS: '' },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('test/fixtures/zones-mixed/example.org.yaml:1:7: zone:');
  });

  it('starts with a node shebang', () => {
    const first = readFileSync(new URL('../../src/cli/bin.ts', import.meta.url), 'utf8').split('\n')[0];
    expect(first).toBe('#!/usr/bin/env node');
  });
});
