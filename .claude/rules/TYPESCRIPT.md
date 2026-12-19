# TypeScript Only

Every file this repo maintains is TypeScript. Git may track no `.js`, `.mjs`, `.cjs` or `.jsx` file except those named in the allowlist at the top of `scripts/typescript-only.mts`. `scripts/typescript-only.test.mts` enforces this under `npm run test:scripts`, which runs on every PR and every push to `main`. See ADR [0005](../../docs/adrs/0005-repository-code-is-typescript-only.md).

## Tooling and scripts: `.mts` through type stripping

- Write tooling as `.mts` (ESM) or, only when CommonJS is required, `.cts`. Never plain `.ts` for tooling: the root `package.json` sets `"type": "module"` for the package, and tooling must not depend on that field, so its extension states its module system.
- Repo tooling stays `.mts` under `scripts/`.
- Run it directly: `node scripts/foo.mts`. Node 22 strips the types; there is no build step and no output file.
- A module that is also a CLI guards its entry point with `if (import.meta.main) main();`, and resolves paths from its own location with `import.meta.dirname`. `import.meta.main` needs Node 22.18+ on the 22 line or 24.2+; on 23.x and 24.0–24.1 it is `undefined`, so a guarded CLI would exit 0 having run nothing. The root `package.json` `engines` field pins that floor.
- Relative imports name the real file: `import { x } from './lib/foo.mts'`.
- Erasable syntax only — no `enum`, `namespace`, constructor parameter properties, or anything else Node cannot strip. `erasableSyntaxOnly` rejects them at type-check time; at run time they fail.
- New tests are `*.test.mts` on `node --test`.
- Type-check: `npm run typecheck:scripts` (`tsconfig.scripts.json`) for `scripts/`; `npm run typecheck` for the package.

## The package: `tsc` to `dist/`

Zonekeeper is published to npm and runs as a JavaScript Action, so `src/` builds to `dist/` with `tsc -p tsconfig.build.json` (`rootDir: src`, `outDir: dist`). Relative imports in `src/` and `test/` name the `.ts` file (`import { run } from './main.ts'`); `rewriteRelativeImportExtensions` rewrites them to `.js` in the output. The plain `tsconfig.json` stays `noEmit` and covers `src`, `test` and `vitest.config.mts`. Vitest runs the tests in Node, with coverage over `src/`. The same erasable-syntax rule applies, so the sources also run under type stripping (the bin test spawns `src/cli/bin.ts` directly).

`dist/` is git-ignored except `dist/action/`, the Action's esbuild bundle (`scripts/bundle-action.mts`), which GitHub runs as committed. `tsconfig.build.json` excludes `src/action/`, so `tsc` builds only the CLI. CI fails when the committed bundle differs from a fresh build. The bundle is the one `ALLOWLIST` entry in `scripts/typescript-only.mts`.

## Typing policy

- `strict: true`, always.
- Data entering from outside — parsed JSON and YAML, Cloudflare API responses, GitHub API responses, `process.argv`, `fetch` bodies, environment variables and Action inputs — is typed `unknown` or as a declared interface, and narrowed before use.
- `any` only with an inline `// reason:` comment saying why narrowing is not worth it.
- Add missing `@types/*` packages as devDependencies.

## Exceptions

When a tool genuinely requires a JavaScript file, add an `ALLOWLIST` entry to `scripts/typescript-only.mts` with a `reason` that names the tool and why it cannot take TypeScript. The entry is reviewed in the PR like any other change. The guard also fails on an entry that no longer covers any JavaScript, so delete an entry when its file converts.
