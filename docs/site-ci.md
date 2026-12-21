# Product site CI

The product site in `site/` is its own npm package, built to `site/dist/` and served from GitHub Pages at `https://zonekeeper.andrewconnell.com/`. Three workflows test it, deploy it and scan it. None of them is a required check, and none of them cuts a release: `release-please-config.json` excludes `site`.

## Workflows

| Workflow | Runs on | Jobs |
| --- | --- | --- |
| `test-site.yml` | PRs and pushes to `main` that touch `site/` or the workflow, and by hand | `unit`: `npm ci`, `typecheck`, `test` and `build` in `site/` on Node 24. `visual`: builds, then `npm run test:visual:linux -- --no-build` in the official Playwright container. |
| `site-pages.yml` | pushes to `main` that touch `site/` or the workflow, and by hand | `build`: the same unit gate, then uploads `site/dist` as the Pages artifact. `deploy`: publishes it to the `github-pages` environment. `agent-checks`: calls `site-agent-checks.yml` against the live site. |
| `site-agent-checks.yml` | Mondays 14:00 UTC, by hand (input `url`), and from `site-pages.yml` after each deploy | `readiness`: the IsItAgentReady scan. `afdocs`: the afdocs scan. Each writes its markdown report to the job summary and uploads its raw JSON as an artifact. |

`test-site.yml` is path-filtered, so it is not a required check: a required check that never reports leaves every PR that does not touch `site/` pending. `site-pages.yml` runs the unit gate again before it deploys, so an untested site never reaches Pages.

## Pages deploy

- Only the `deploy` job writes. It gets `pages: write` and `id-token: write`, and every other job keeps the workflow's `contents: read`.
- The `build` job installs without a dependency cache, so a poisoned cache cannot ship in the site.
- The `pages` concurrency group runs one deployment at a time and never cancels one in progress.
- The custom domain is a repository Pages setting, so `site/dist` carries no `CNAME` file. The one-time Pages setup is in [`build-code-release.md`](build-code-release.md) section 6.

The post-deploy scan is a final job in `site-pages.yml` that calls the reusable `site-agent-checks.yml`, not a `workflow_run` trigger. zizmor's `dangerous-triggers` audit reports every `workflow_run` workflow as a high-severity finding, and the reusable call scans only after a deployment the same run made, with read-only permissions.

## Visual baselines

Baselines live beside their specs as `site/e2e/*.spec.ts-snapshots/*-linux.png` and `*-darwin.png`. CI checks only the linux ones. `test:visual:linux` runs Playwright in `mcr.microsoft.com/playwright:v<version>-noble`, the same image a laptop uses, so local and CI linux baselines agree. On a failure, the `playwright-linux` artifact holds the report and diffs from `site/.build/playwright/linux/`.

To refresh the linux baselines without Docker:

1. Run **Test site** from the Actions tab on your branch, with `update_snapshots` ticked.
1. Download the `visual-baselines-linux` artifact. It holds only the baselines whose bytes changed, with their repo paths.
1. Unpack it over the repo root, review the diff, and commit it.

The run uses `--update-snapshots=all`, which also rewrites baselines carrying sub-threshold drift, so review every file before committing. The workflow never commits.

## Agent scans

The scans run from `site/scripts/` and need no install: curl and jq are on the runner, and `npx` fetches afdocs.

| Script | Scanner | Output |
| --- | --- | --- |
| `verify-agent-readiness.sh [URL]` | [IsItAgentReady](https://isitagentready.com/) | level, every check by category, and what the next level requires (`agent-readiness/report.jq`) |
| `verify-agent-friendly-docs.sh [URL] [afdocs flags]` | [afdocs](https://afdocs.dev/), pinned to 0.21.0 | grade, every check linked to the spec, section scores, failing pages and fixes (`agent-docs/report.jq`) |

Both default to the live site. `JSON_OUT=<file>` keeps the readiness JSON, and `OUT_DIR=<dir>` keeps the afdocs JSON, the page list and the uncapped failing-pages list. The afdocs page list is every URL in the target's `sitemap.xml`, tagged by section (`agent-docs/build-pages.mts`), cut to an evenly spaced 50 when the sitemap is longer. Pass `--sampling` or `--urls` to let afdocs choose pages instead.

```bash
npm --prefix site run verify:agent-readiness
npm --prefix site run verify:agent-docs -- https://zonekeeper.andrewconnell.com/ --sampling none
```

A failing check is a finding in the report, not a failed run. A scan fails only when its scanner returns no usable JSON.

The report and page-list tests are `site/scripts/**/*.test.mts` on `node --test`. The root `npm run test:scripts` runs them, and `npm run typecheck:scripts` type-checks them, so `test-scripts.yml` covers them on every PR. Upgrading afdocs is a deliberate change: `agent-docs/report.jq` reads its JSON shape.
