import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Guard for what `npm publish` ships. The tarball is whatever
// package.json's `files` and `bin` say, and nothing else checks it
// before a release: a missing bin, a bin without its shebang, or
// sources and tooling leaking into the package would all publish
// cleanly. Builds first, then asks npm for the file list.

const REPO_ROOT = resolve(import.meta.dirname, '..');

interface PackEntry {
  files: { path: string }[];
}

test('the npm tarball ships the built bin and nothing from the source tree', () => {
  execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'ignore' });
  const [pack] = JSON.parse(
    execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }),
  ) as PackEntry[];
  const paths = pack!.files.map((f) => f.path);

  for (const p of [
    'dist/cli/bin.js',
    'dist/cli/main.js',
    'dist/version.js',
    'dist/engine/diff.js',
    'dist/engine/validate.js',
    'schema/zone.schema.json',
    'package.json',
    'README.md',
    'LICENSE',
  ]) {
    assert.ok(paths.includes(p), `tarball is missing ${p}`);
  }
  assert.deepEqual(
    paths.filter((p) => /^(src|test|scripts|docs|\.github|\.claude)\//.test(p)),
    [],
  );
  // GitHub runs the Action bundle from the repository at its tag, never
  // from npm, so the CLI package leaves it out
  assert.deepEqual(paths.filter((p) => p.startsWith('dist/action/')), []);
  assert.match(
    readFileSync(join(REPO_ROOT, 'dist/cli/bin.js'), 'utf8'),
    /^#!\/usr\/bin\/env node\n/,
  );
});

test('the built bin finds the schema it ships with', () => {
  execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'ignore' });
  const out = execFileSync(
    process.execPath,
    ['dist/cli/bin.js', 'validate', '--zones', 'test/fixtures/zones', 'example.com'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(out, '✔ test/fixtures/zones/example.com.yaml is valid\n');
});

test('the package is scoped, and its command is still zonekeeper', () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
    name: string;
    bin: Record<string, string>;
    publishConfig: { access: string; tag: string };
  };
  assert.equal(pkg.name, '@andrewconnell/zonekeeper');
  assert.deepEqual(Object.keys(pkg.bin), ['zonekeeper']);
  // a scoped package is private on npm unless it says otherwise
  assert.equal(pkg.publishConfig.access, 'public');
});
