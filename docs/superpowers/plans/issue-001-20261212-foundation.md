# Foundation: repo conventions, toolchain, and the npm name — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the empty `andrewconnell/zonekeeper` repo into a single TypeScript package that follows Slingshot's conventions (Claude rules, ADRs, release-please, hardened CI, guards), with a minimal real `zonekeeper` bin ready to publish as `0.0.1` under the `next` dist-tag to hold the npm name.

**Architecture:** Slingshot (`andrewconnell/slingshot` at `39f5410`, PR #14) is the source for every convention file; this plan says, per file, whether it is copied verbatim, adapted (with the exact edits), or dropped. Slingshot is a four-package workspace that deploys Workers; Zonekeeper is one published npm package that is also a JavaScript Action, so the workspace, Workers, D1 and release-gate machinery are dropped and the package compiles with `tsc` to `dist/`.

**Tech Stack:** Node `>=22.18.0 <23 || >=24.2.0` (`.nvmrc` 24, the Action runtime is `node24`), TypeScript 7 (`strict`), Vitest 5 with `@vitest/coverage-v8`, `node --test` for `scripts/*.test.mts`, release-please v5 (manifest mode), actionlint, zizmor 1.32.0, `gh actions-lock` v0.4.1.

**Spec:** `andrewconnell/andrewconnell.com` `docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md` (copied into this repo by Task 7). Issue: [#1](https://github.com/andrewconnell/zonekeeper/issues/1). Source repo: `/Users/ac/repos/slingshot` (referred to below as `$SLINGSHOT`).

## Global Constraints

- The tree holds no zone IDs, real zone data or secrets; fixtures use `example.com`-style data. The only 32-hex string allowed is the spec's placeholder `0123456789abcdef0123456789abcdef`.
- MIT licence (already committed).
- Copy conventions from Slingshot, not from andrewconnell.com: one port, kept in step. Where this plan does not say "adapt", copy verbatim.
- npm package `zonekeeper` (unscoped), bin `zonekeeper`.
- `strict: true`; compiled to `dist/` with `tsc` (not type stripping) for `src/`; repo tooling stays `.mts` under `scripts/` run by Node type stripping.
- One release-please unit, tags `vX.Y.Z` with no component prefix; Conventional Commits.
- Every action SHA-pinned with its tag as a trailing comment; `permissions: contents: read` at the top of every workflow; `persist-credentials: false` on every checkout.
- Dependabot: monthly grouped `ci:` updates for actions, plus npm.
- Prose in markdown is unwrapped (one line per paragraph); ordered lists use `1.` for every item.
- Commits: Conventional Commits, footer `related #1` on every commit of this branch; signed.

## Review Focus

1. **Bin that runs nothing.** A bin built from `src/` must print its version under every supported Node, not exit 0 silently. Task 1 tests the bin by spawning it, not only by calling `run()`.
1. **A broken tarball.** `npm publish` ships whatever `files` and `bin` say. The tarball must contain `dist/cli/bin.js` (with its `#!/usr/bin/env node` line), `package.json`, `README.md` and `LICENSE`, and nothing from `src/`, `test/`, `scripts/` or `docs/`. Task 4 adds `scripts/package-contents.test.mts`.
1. **The release train stalls on the title.** With `include-component-in-tag: false` the rendered release PR title differs from Slingshot's; the round-trip guard must render it the way release-please does for this config. Task 2 pins the exact title `chore: release 0.1.0`.
1. **Wrong tag shape in `which-units`.** Slingshot hard-codes `<component>@<version>`; here the last-release tag is `v<version>`. Task 2 tests `tagFor` against the config.
1. **False positives in the zone-ID guard.** Git SHAs (40 hex), lockfile hashes and the spec placeholder must pass; a 32-hex string in any other tracked text file must fail. Task 5 tests each.

---

## File map

| Path | Source | Task |
|---|---|---|
| `package.json`, `package-lock.json`, `.nvmrc`, `.gitignore`, `.vscode/*` | new / adapt | 1 |
| `tsconfig.json`, `tsconfig.build.json`, `vitest.config.mts` | new | 1 |
| `src/version.ts`, `src/cli/main.ts`, `src/cli/bin.ts`, `test/cli/*.test.ts` | new | 1 |
| `release-please-config.json`, `.release-please-manifest.json` | adapt | 2 |
| `scripts/which-units.mts`, `scripts/which-units.test.mts`, `scripts/release-title-pattern.test.mts` | adapt | 2 |
| `.github/workflows/{test-scripts,test-package,release-please,version-advisor}.yml` | copy / adapt / new | 3 |
| `.github/actions/setup-build-env/action.yml`, `.github/dependabot.yml`, `.github/zizmor.yml`, `.github/settings-names.json`, `.github/ISSUE_TEMPLATE/*`, `.github/workflows/actions.lock` | copy / adapt / generated | 3 |
| `tsconfig.scripts.json`, remaining `scripts/*.mts` guards, `scripts/settings-names/*` | copy | 4 |
| `scripts/package-contents.test.mts` | new | 4 |
| `scripts/no-zone-ids.mts`, `scripts/no-zone-ids.test.mts` | new (replaces Slingshot's `no-committed-ids`) | 5 |
| `CLAUDE.md`, `.claude/rules/*`, `.claude/settings.json`, `.claude/commands/squash-merge.md` | adapt | 6 |
| `docs/**`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md` | copy / adapt / new | 7 |

Dropped from Slingshot, with the reason recorded in `CLAUDE.md` only where a reader would look for it: `packages/*` (single package), `tsconfig.base.json`, `.claude/rules/WORKERS.md`, the `wrangler` deny rules, `.github/actions/check-pending-release` and the release gate (nothing deploys; npm publishing arrives in #10), `test-packages.yml`'s change detection, `scripts/package-tests-coverage.test.mts`, `scripts/no-committed-ids.*`, ADR 0003 (release-gated deploys), ADR 0009 (naming conventions; Zonekeeper has one name).

---

### Task 1: The package, its toolchain and the name-holding bin

**Files:**
- Create: `package.json`, `.nvmrc`, `.gitignore`, `.vscode/extensions.json`, `.vscode/settings.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.mts`, `src/version.ts`, `src/cli/main.ts`, `src/cli/bin.ts`
- Test: `test/version.test.ts`, `test/cli/main.test.ts`, `test/cli/bin.test.ts`

**Interfaces:**
- Produces: `packageVersion(): string` in `src/version.ts` (reads the root `package.json` through `new URL('../package.json', import.meta.url)`, which resolves to the same file from `src/` and `dist/`); `run(argv: readonly string[], io: { out: (s: string) => void; err: (s: string) => void }): number` in `src/cli/main.ts`; `src/cli/bin.ts` is the bin entry and nothing imports it.
- Produces: npm scripts `build`, `typecheck`, `test`, `test:coverage` (Tasks 3 and 4 call them).

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "zonekeeper",
  "version": "0.0.1",
  "description": "Cautious DNS-as-code for Cloudflare: a GitHub Action and CLI that cannot change a record you have not handed it.",
  "license": "MIT",
  "author": "Andrew Connell",
  "homepage": "https://github.com/andrewconnell/zonekeeper#readme",
  "repository": { "type": "git", "url": "git+https://github.com/andrewconnell/zonekeeper.git" },
  "bugs": { "url": "https://github.com/andrewconnell/zonekeeper/issues" },
  "keywords": ["cloudflare", "dns", "dns-as-code", "github-action", "gitops"],
  "type": "module",
  "bin": { "zonekeeper": "dist/cli/bin.js" },
  "files": ["dist"],
  "engines": { "node": ">=22.18.0 <23 || >=24.2.0" },
  "publishConfig": { "access": "public", "tag": "next" },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:coverage": "vitest run --coverage",
    "prepublishOnly": "npm run build"
  }
}
```

`publishConfig.tag: next` makes an accidental `npm publish` land on `next`, never `latest`. Task 2 adds the `scripts/` npm scripts. Then `npm install -D typescript@^7.0.2 @types/node@^26.6.12 vitest@^5.1.2 @vitest/coverage-v8@^5.1.2 js-yaml@^5.6.0` (same ranges as Slingshot; `js-yaml` is for the `scripts/` guards). No runtime dependencies.

- [ ] **Step 2: Write the config files**

- `.nvmrc`: `24`.
- `.gitignore`: Slingshot's, minus `.wrangler/` and `.dev.vars`. `dist/` stays ignored; #10 decides what of `dist/` is committed for the Action bundle.
- `.vscode/*`: copy from `$SLINGSHOT`; drop any Workers- or wrangler-only entries.
- `tsconfig.json`: `strict`, `target: es2023`, `module`/`moduleResolution: nodenext`, `rewriteRelativeImportExtensions` (lets `src/` import `./x.ts` and emits `./x.js`; no `allowImportingTsExtensions`, which would forbid emitting), `verbatimModuleSyntax`, `erasableSyntaxOnly`, `types: ["node"]`, `skipLibCheck`, `noEmit`; include `src/**/*.ts`, `test/**/*.ts`, `vitest.config.mts`.
- `tsconfig.build.json`: extends `./tsconfig.json`; `noEmit: false`, `rootDir: src`, `outDir: dist`; include `src/**/*.ts` only.
- `vitest.config.mts`: Slingshot's `packages/cli/vitest.config.mts` with coverage `include: ['src/**/*.ts']`, `exclude: ['src/cli/bin.ts']` (covered by the spawn test, which v8 does not measure), thresholds 100/100/100/100, `reportsDirectory: '.build/coverage'`.

- [ ] **Step 3: Write the failing tests**

`test/version.test.ts`:

```ts
it('reads the version from the root package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  expect(packageVersion()).toBe(pkg.version);
  expect(packageVersion()).toMatch(/^\d+\.\d+\.\d+/);
});
```

`test/cli/main.test.ts` (capture `out`/`err` into arrays):

```ts
it('prints the bare version for --version and -v', () => {
  for (const flag of ['--version', '-v']) {
    const { code, out, err } = call([flag]);
    expect(code).toBe(0); expect(out).toEqual([`${packageVersion()}\n`]); expect(err).toEqual([]);
  }
});
it('prints name, version, status and repo URL with no arguments', () => {
  const { code, out } = call([]);
  expect(code).toBe(0);
  expect(out.join('')).toBe(
    `zonekeeper ${packageVersion()}\n` +
    'Cautious DNS-as-code for Cloudflare. Early pre-release: no commands yet.\n' +
    'https://github.com/andrewconnell/zonekeeper\n');
});
it('rejects anything else on stderr with exit 1', () => {
  const { code, out, err } = call(['plan']);
  expect(code).toBe(1); expect(out).toEqual([]);
  expect(err.join('')).toBe('zonekeeper: unknown command "plan". This pre-release has no commands yet.\nhttps://github.com/andrewconnell/zonekeeper\n');
});
```

`test/cli/bin.test.ts`: `spawnSync(process.execPath, ['src/cli/bin.ts', '--version'])` from the repo root; expect `status` 0 and `stdout` `${packageVersion()}\n`. Also assert the first line of `src/cli/bin.ts` is `#!/usr/bin/env node`.

- [ ] **Step 4: Run them to verify they fail**

Run: `npm test`. Expected: FAIL, modules `src/version.ts` and `src/cli/main.ts` not found.

- [ ] **Step 5: Implement `packageVersion()`, `run()` and `bin.ts`**

`bin.ts` is three lines: the shebang, the import of `run` from `./main.ts`, and `process.exitCode = run(process.argv.slice(2), { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });`. No `import.meta.main` guard is needed because nothing imports `bin.ts`.

- [ ] **Step 6: Verify**

Run: `npm run typecheck && npm run test:coverage && npm run build && node dist/cli/bin.js --version && head -1 dist/cli/bin.js`
Expected: tests pass at 100% coverage; prints `0.0.1`; prints `#!/usr/bin/env node`.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json .nvmrc .gitignore .vscode tsconfig.json tsconfig.build.json vitest.config.mts src test
git commit -m "build: add package, toolchain and version-only bin" -m "related #1"
```

---

### Task 2: release-please, one unit, `vX.Y.Z` tags

**Files:**
- Create: `release-please-config.json`, `.release-please-manifest.json`, `scripts/which-units.mts`, `scripts/which-units.test.mts`, `scripts/release-title-pattern.test.mts`, `tsconfig.scripts.json`
- Modify: `package.json` (scripts)

**Interfaces:**
- Consumes: root `package.json` version `0.0.1` (Task 1).
- Produces: `tagFor(unitPath: string, component: string, manifest: Manifest, config?: TagConfig): string | null` in `scripts/which-units.mts`, where `TagConfig = { 'include-component-in-tag'?: boolean; 'include-v-in-tag'?: boolean; 'tag-separator'?: string }` read from `release-please-config.json`; the CLI flags `--base/--head/--title`, `--check-paths`, `--pending --unit .` unchanged (Task 3's `version-advisor.yml` calls them).

- [ ] **Step 1: Write the config**

`release-please-config.json`:

```json
{
  "$schema": "https://raw.githubusercontent.com/googleapis/release-please/main/schemas/config.json",
  "include-component-in-tag": false,
  "include-v-in-tag": true,
  "bump-minor-pre-major": true,
  "draft": false,
  "packages": {
    ".": {
      "release-type": "node",
      "component": "zonekeeper",
      "pull-request-title-pattern": "chore: release${component} ${version}",
      "exclude-paths": [".claude", ".superpowers", "docs"]
    }
  }
}
```

`bump-minor-pre-major: true` so a breaking change before 1.0 bumps the minor; v1.0.0 is a deliberate launch step (#10, `release-as`), never an accident. `.release-please-manifest.json`: `{ ".": "0.0.1" }`, matching the version published to hold the name.

Add to `package.json` scripts, verbatim from `$SLINGSHOT/package.json`: `typecheck:scripts`, `test:scripts` (`node --test scripts/*.test.mts scripts/settings-names/*.test.mts`), `lint:workflows`, `lint:workflows:security`, `actions:lock`, `actions:lock:verify`. Copy `tsconfig.scripts.json` verbatim.

- [ ] **Step 2: Copy and adapt the tests first**

Copy `$SLINGSHOT/scripts/which-units.test.mts` and `release-title-pattern.test.mts`. Edits:
- `which-units.test.mts`: every expected tag `slingshot@x.y.z` becomes `vx.y.z`; add a test that `tagFor('.', 'zonekeeper', { '.': '0.0.1' }, { 'include-component-in-tag': false, 'include-v-in-tag': true })` returns `'v0.0.1'`, and one that Slingshot's config shape still yields `'slingshot@1.0.1'` (keeps the function general).
- `release-title-pattern.test.mts`: render the title with the component release-please passes for this config. With `include-component-in-tag: false` that is no component, so assert the rendered title is exactly `chore: release 0.1.0` for version `0.1.0`, and that it round-trips through the ported `generateMatchPattern`.

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test scripts/which-units.test.mts scripts/release-title-pattern.test.mts`
Expected: FAIL on the `v0.0.1` and empty-component expectations.

- [ ] **Step 4: Adapt `scripts/which-units.mts`**

Copy from `$SLINGSHOT`. Change `tagFor` to build the tag from `TagConfig` (defaults as release-please's: component included, `v` included, separator `-`) and pass the root config through from the `--pending` path. Update the doc comment's example to `v0.0.1`.

- [ ] **Step 5: Verify**

Run: `npm run typecheck:scripts && node --test scripts/which-units.test.mts scripts/release-title-pattern.test.mts && node scripts/which-units.mts --check-paths`
Expected: all pass; `--check-paths` reports every configured path exists.

- [ ] **Step 6: Commit**

```bash
git add release-please-config.json .release-please-manifest.json tsconfig.scripts.json scripts package.json
git commit -m "build: configure release-please with vX.Y.Z tags" -m "related #1"
```

---

### Task 3: CI workflows, composite action, Dependabot and issue templates

**Files:**
- Create: `.github/workflows/test-scripts.yml`, `.github/workflows/test-package.yml`, `.github/workflows/release-please.yml`, `.github/workflows/version-advisor.yml`, `.github/actions/setup-build-env/action.yml`, `.github/dependabot.yml`, `.github/zizmor.yml`, `.github/settings-names.json`, `.github/ISSUE_TEMPLATE/{bug,generic,config}.yml`, `.github/workflows/actions.lock`

**Interfaces:**
- Consumes: npm scripts from Tasks 1 and 2.
- Produces: required-check job names, exactly: `Run scripts/ unit tests`, `Audit workflows with zizmor`, `Verify workflow lockfile` (in `test-scripts.yml`) and `package-tests` (in `test-package.yml`). The ruleset in the PR's *Before merge* list names these four.

- [ ] **Step 1: Copy verbatim** `test-scripts.yml`, `release-please.yml`, `version-advisor.yml`, `setup-build-env/action.yml`, `zizmor.yml`, `settings-names.json`, `ISSUE_TEMPLATE/*`. Then set `NODE_VERSION: 24.x` in both workflows that use it and `default: '24.x'` in `setup-build-env`. In the issue templates, replace any Slingshot-specific area or wording with Zonekeeper's labels (`area:engine`, `area:cli`, `area:action`, `area:build`, `area:documentation`).

- [ ] **Step 2: Write `test-package.yml`** (adapted from Slingshot's `test-packages.yml`, no change detection)

- Triggers: `pull_request` (`opened, reopened, synchronize`, no paths filter so `package-tests` always reports), `push` to `main` (paths: `src/**`, `test/**`, `package.json`, `package-lock.json`, `tsconfig*.json`, `vitest.config.mts`, `.nvmrc`, the workflow itself), `workflow_dispatch`.
- `permissions: contents: read`; concurrency cancels superseded runs.
- Job `test` (name `Test on Node ${{ matrix.node }}`), matrix `node: ['22.x', '24.x']`, `fail-fast: false`: checkout (`persist-credentials: false`), setup-node with npm cache, `npm ci`, `npm run typecheck`, `npm run build`, `node dist/cli/bin.js --version`, `npm run test:coverage`. The coverage summary, step-summary publish and artifact upload steps (copied from Slingshot with the path `.build/coverage/`) run on the `24.x` leg only.
- Job `package-tests` (name `package-tests`): `needs: [test]`, `if: always()`, fails on `failure` or `cancelled`, as Slingshot's roll-up.

- [ ] **Step 3: Adapt `dependabot.yml`**

Copy, keep the actions block (directories `/` and `/.github/actions/*`, monthly, cooldown 7, prefix `ci`, one group). For npm: one directory `/`, monthly, cooldown 7, groups `dev-dependencies` and `production-dependencies`; `commit-message.prefix: build` with `prefix-development: build` too. Change the comment above it to say this is one package, not a workspace.

- [ ] **Step 4: Lock and lint**

Run: `npm run actions:lock && npm run lint:workflows && npm run lint:workflows:security && npm run actions:lock:verify`, then the local-action path check loop from `$SLINGSHOT/CLAUDE.md` (*Workflow lockfile*).
Expected: actionlint clean, zizmor no medium+ findings, lockfile verifies, every local action prints `OK`.

- [ ] **Step 5: Commit**

```bash
git add .github
git commit -m "ci: add test, release and advisor workflows" -m "related #1"
```

---

### Task 4: Repo guards

**Files:**
- Create (copy verbatim from `$SLINGSHOT/scripts/`): `actions-pinned.test.mts`, `actions-lock-local-deps.test.mts`, `composite-action-metadata.test.mts`, `zizmor-version.test.mts`, `typescript-only.mts`, `typescript-only.test.mts`, `settings-names.test.mts`, `settings-names/{check,convention,scan}.mts` and their tests
- Create: `scripts/package-contents.test.mts`

**Interfaces:**
- Consumes: workflows from Task 3, `npm run build` from Task 1.

- [ ] **Step 1: Copy the guards and run them**

Run: `npm run typecheck:scripts && npm run test:scripts`
Expected: PASS. If a copied guard names a Slingshot path (`test-packages.yml`, `packages/`, `check-pending-release`), change it to the Zonekeeper equivalent and say so in the commit body; do not weaken an assertion.

- [ ] **Step 2: Write `scripts/package-contents.test.mts`**

One `node:test` test: run `npm run build`, then `npm pack --dry-run --json`, parse `[0].files[].path`, and assert:

```ts
for (const p of ['dist/cli/bin.js', 'dist/cli/main.js', 'dist/version.js', 'package.json', 'README.md', 'LICENSE']) assert.ok(paths.includes(p), p);
assert.deepEqual(paths.filter((p) => /^(src|test|scripts|docs|\.github|\.claude)\//.test(p)), []);
assert.match(readFileSync('dist/cli/bin.js', 'utf8'), /^#!\/usr\/bin\/env node\n/);
```

- [ ] **Step 3: Run it**

Run: `node --test scripts/package-contents.test.mts`
Expected: PASS (it must fail if `files` is removed from `package.json`; check once by hand, then restore).

- [ ] **Step 4: Commit**

```bash
git add scripts
git commit -m "test: port repo guards and check the npm tarball" -m "related #1"
```

---

### Task 5: The no-zone-IDs guard

**Files:**
- Create: `scripts/no-zone-ids.mts`, `scripts/no-zone-ids.test.mts`

**Interfaces:**
- Produces: `findZoneIds(path: string, text: string): Violation[]` where `Violation = { file: string; line: number; match: string }`, and `checkTree(root: string): Violation[]` over `git ls-files`. CLI: `node scripts/no-zone-ids.mts` exits 1 and prints `file:line` per hit.

- [ ] **Step 1: Write the failing tests**

```ts
test('flags a 32-hex token as a Cloudflare id', () => {
  assert.deepEqual(findZoneIds('zones/a.yaml', `zoneId: ${ID}\n`),
    [{ file: 'zones/a.yaml', line: 1, match: ID }  // ID: a 32-hex sample built at run time so this file holds none]);
});
test('allows the spec placeholder', () => {
  assert.deepEqual(findZoneIds('a.yaml', 'zoneId: 0123456789abcdef0123456789abcdef'), []);
});
test('ignores 40-hex git SHAs and longer hex runs', () => {
  assert.deepEqual(findZoneIds('w.yml', 'uses: a/b@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7'), []);
});
test('flags uppercase hex too', () => { /* 32 uppercase hex chars → one violation */ });
test('skips package-lock.json and actions.lock', () => { /* same input as the first test → [] for both paths */ });
test('the tracked tree is clean', () => { assert.deepEqual(checkTree(REPO_ROOT), []); });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test scripts/no-zone-ids.test.mts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

Token regex `/(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/g` per line; skip the two lockfiles and binary files (any NUL byte). Header comment in Slingshot's style: why (public repo; zone and account IDs are 32-hex), how to run.

- [ ] **Step 4: Verify**

Run: `npm run typecheck:scripts && npm run test:scripts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/no-zone-ids.mts scripts/no-zone-ids.test.mts
git commit -m "test: guard against committed Cloudflare ids" -m "related #1"
```

---

### Task 6: Claude Code configuration

**Files:**
- Create: `CLAUDE.md`, `.claude/rules/{ADR,COMMITS,MARKDOWN,SUPERPOWERS,TYPESCRIPT}.md`, `.claude/settings.json`, `.claude/commands/squash-merge.md`

- [ ] **Step 1: Copy verbatim** `ADR.md`, `COMMITS.md`, `MARKDOWN.md`. `SUPERPOWERS.md`: replace `andrewconnell/slingshot` with `andrewconnell/zonekeeper` in the PR-link example. `squash-merge.md`: change the `VERSION` example to `contributes a minor bump to zonekeeper (currently 0.1.0)`; remove nothing else.

- [ ] **Step 2: Adapt `TYPESCRIPT.md`**

Keep the tooling section, but the root `package.json` here has `"type": "module"`, so say tooling stays `.mts` so its module system never depends on that field. Replace the two package sections with one: `src/` compiles with `tsc -p tsconfig.build.json` (`rootDir: src`, `outDir: dist`), relative imports name the `.ts` file and `rewriteRelativeImportExtensions` emits `.js`; `tsconfig.json` stays `noEmit` over `src` and `test`; Vitest runs in Node. Keep the typing policy and exceptions verbatim.

- [ ] **Step 3: Adapt `.claude/settings.json`**

Same `allow` list plus `Bash(npx tsc *)` already present; drop every `wrangler` and `--remote` deny; add deny `Bash(npm publish*)` and `Bash(*npm dist-tag*)` (publishing is manual now and moves to trusted publishing in #10). Keep `superpowers` and `cloudflare` plugins and the marketplace block.

- [ ] **Step 4: Write `CLAUDE.md`**

Slingshot's structure and wording, rewritten for Zonekeeper:
- *Project Overview*: the spec's Intent and three-state model in one paragraph; one package that is both the npm CLI and the JavaScript Action; no hosted infrastructure; public repo, no zone IDs or real zone data (ADR 0001, 0002).
- *Build & Dev Commands*: `npm install`, `npm run build`, `npm run typecheck`, `npm test`, `npm run test:coverage`, and the six `scripts`/workflow commands verbatim.
- *Repo Structure*: `src/`, `test/`, `scripts/`, `docs/`, `.github/`, `.claude/` (and, from later issues, `schema/`, `examples/`, `action.yml`).
- *Rules*, *Branching Strategy*, *Commit Conventions*: verbatim minus Workers.
- *Versioning & Releases*: one unit, component `zonekeeper`, root `.`, tags `vX.Y.Z`; `bump-minor-pre-major`; keep the bracket-group, never-retitle and `related`→`closes` paragraphs verbatim; drop the release-gate paragraph and say instead that nothing deploys and npm publishing arrives with #10.
- *CI/CD*: *Action pins*, *Workflow lockfile*, *Workflow security audit* verbatim (drop the partial-clone exception sentence, since no gated checkout exists); drop *Release gate*; add one line that `test-package.yml` runs on Node 22 and 24 and `package-tests` is the required roll-up.
- *Notes*: specs and plans rule (ADR 0004 → this repo's number), TypeScript only.

- [ ] **Step 5: Verify**

Run: `grep -rn -i 'slingshot\|wrangler\|workers\|D1\|KV' CLAUDE.md .claude/` — every remaining hit is intentional (the "copied from Slingshot" note, the `cloudflare` plugin). Then `npm run test:scripts` (the TypeScript-only and settings guards still pass).

- [ ] **Step 6: Commit**

```bash
git add CLAUDE.md .claude
git commit -m "docs: add CLAUDE.md and project rules" -m "related #1"
```

---

### Task 7: Docs, ADRs and the founding design

**Files:**
- Create: `docs/README.md`, `docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md`, `docs/superpowers/plans/.gitkeep`, `docs/adrs/README.md`, `docs/adrs/0000-adr-template.md`, `docs/adrs/0001`–`0008`, `docs/build-code-release.md`, `docs/ci-naming-conventions.md`, `CONTRIBUTING.md`, `SECURITY.md`
- Modify: `README.md`

- [ ] **Step 1: Copy the founding design** from `/Users/ac/repos/andrewconnell.com/docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md` (at `2bce9e131`). Only change the `Home:` line, as Slingshot did: "It lives in the `andrewconnell/zonekeeper` repo as that repo's founding design." Keep the filename (the issue number is andrewconnell.com's #1333, like Slingshot's `issue-1066-`).

- [ ] **Step 2: ADRs.** Copy `0000-adr-template.md` and the README index format. Numbering is fresh:

| # | File | Source |
|---|---|---|
| 0001 | `0001-three-state-record-safety-model.md` | new, from the spec: managed / protected (required reason) / undeclared / Cloudflare-owned; deletion only by `state: absent` on managed records; `apply` reads only the managed bucket; apply equals the reviewed plan (fingerprint); alternatives rejected (delete-by-omission as DNSControl/OctoDNS/Terraform do; a single `managed` flag without required reasons) |
| 0002 | `0002-cloudflare-only-no-hosted-infrastructure.md` | adapt Slingshot 0001 to the spec's Non-goals and Constraints: Cloudflare-only behind one API module; runs only in the consumer's Actions or on the user's machine |
| 0003 | `0003-one-release-unit-with-v-tags.md` | adapt Slingshot 0002: CLI and Action in one package and one tag `vX.Y.Z`, floating `v1` later, `bump-minor-pre-major`, `0.0.1` hand-published to hold the name |
| 0004 | `0004-superpowers-plans-never-reach-main.md` | Slingshot 0004, repo name swapped |
| 0005 | `0005-repository-code-is-typescript-only.md` | Slingshot 0005, the build section rewritten for `tsc` to `dist/` |
| 0006 | `0006-tests-gate-prs.md` | Slingshot 0006 minus everything about deploys; the gate is `package-tests` and `test-scripts.yml` on every PR |
| 0007 | `0007-least-privilege-workflows-and-zizmor.md` | Slingshot 0007 |
| 0008 | `0008-workflow-dependencies-are-locked-in-actions-lock.md` | Slingshot 0008 |

Every copied ADR: renumber cross-links, set `approval_date: 2026-12-12`, replace Slingshot references in Current State with Zonekeeper's, and add `- PR: [#NNN](https://github.com/andrewconnell/zonekeeper/pull/NNN)` once the PR exists (Task 8).

- [ ] **Step 3: `docs/build-code-release.md`.** Adapt Slingshot's: keep *The whole flow* (diagram minus deploy), *Code*, *Versioning*, *Skip markers*, *Runbook* (minus the gate commands), *Repository settings* (the ruleset JSON with the four check names from Task 3, squash-only merge settings, the release-please App), *Failure modes* (minus gate ones), *Reference*. Replace *Release gate* and *Deploy targets* with a short *Publishing* section: today the `0.0.1` name-hold is published by hand from `main` with `npm publish` (dist-tag `next` via `publishConfig`); #10 replaces this with trusted publishing.

- [ ] **Step 4: The rest.** `docs/ci-naming-conventions.md` and `docs/README.md` copied, Slingshot names swapped. `CONTRIBUTING.md` and `SECURITY.md` adapted (SECURITY: report through GitHub private vulnerability reporting; the edit-token and fork-PR model is documented with the Action in #9). `README.md`: keep the tagline, add a status line ("Early pre-release: the `0.0.x` package only holds the name. Follow #12 for v1."), the three-state table from the spec, and links to the design and ADRs. No install instructions yet.

- [ ] **Step 5: Verify**

Run: `npm run test:scripts` and `grep -rnE '^\s*([2-9]|[1-9][0-9]+)\. ' --include=*.md docs README.md CONTRIBUTING.md SECURITY.md CLAUDE.md .claude` (expect no output: every ordered item is `1.`), then read each new doc once for leftover Slingshot facts.

- [ ] **Step 6: Commit**

```bash
git add docs README.md CONTRIBUTING.md SECURITY.md
git commit -m "docs: add founding design, ADRs and release docs" -m "related #1"
```

---

### Task 8: Verify from a clean clone, ADR check, PR

- [ ] **Step 1: Clean-clone verification**

```bash
tmp=$(mktemp -d) && git clone -q --branch issue-001-foundation "$PWD" "$tmp/zk" && cd "$tmp/zk" && \
npm ci && npm run typecheck && npm run build && npm run test:coverage && npm run typecheck:scripts && npm run test:scripts && \
npm run lint:workflows && npm run lint:workflows:security && npm run actions:lock:verify && node dist/cli/bin.js
```

Expected: every command passes; the last prints the three-line banner.

- [ ] **Step 2: ADR check** (`.claude/rules/ADR.md`): list any decision made while executing that no ADR records; confirm with Andrew before adding one.

- [ ] **Step 3: Push and open the PR**

Title `build: bootstrap repo conventions and toolchain` (hidden type: no release). Body: what landed, notes for review, verification, `closes #1`, and these sections (step 8 of `/squash-merge` reads them):

```markdown
## Before merge
- [ ] 🚨 MERGE BLOCKER install the release-please GitHub App on andrewconnell/zonekeeper, then `gh variable set CI_RELEASE_PLEASE_APP_CLIENT_ID` and `gh secret set CI_RELEASE_PLEASE_APP_PRIVATE_KEY`
- [ ] create the `Lockdown main` ruleset (docs/build-code-release.md, *Repository settings*)
- [ ] `gh repo edit andrewconnell/zonekeeper --enable-merge-commit=false --enable-rebase-merge=false --enable-squash-merge --delete-branch-on-merge`

## After merge
- [ ] hold the npm name from `main`: `npm login`, `npm ci && npm publish` (lands on `next` through `publishConfig`), then `npm view zonekeeper dist-tags`
```

Then add the PR link to the ADRs (Step 2 of Task 7) in one more commit, push, and wait for the four required checks to pass.
