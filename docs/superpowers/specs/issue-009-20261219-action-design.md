# Issue #9: the Action (plan comment, reviewed-plan fingerprint, apply, drift)

## Intent

The Action is where the safety model meets CI. A pull request shows the exact plan; the merge applies only that reviewed plan; a schedule reports drift. The edit token must be unreachable from a pull request, and an apply must do exactly what the reviewed plan showed. The founding design ([`issue-1333-20261212-zonekeeper-design.md`](issue-1333-20261212-zonekeeper-design.md), section "The Action") holds the behaviour; this spec settles what it left open and how #9 gets built and proven.

#9 ends with a real run, not only a green suite: the fingerprint check and comment matching are the kind of code that passes unit tests and fails on real GitHub events.

## Goals

- One JavaScript Action (`runs.using: node24`), `command` input `validate`, `plan`, `apply` or `drift`; other inputs `zones`, `github-token`, `allow-unreviewed`. Cloudflare tokens arrive through the job's `env`.
- **plan** on a same-repo `pull_request`: validate, plan every zone, post or update one plan comment carrying the fingerprint, even with no managed changes.
- **fork or Dependabot PR**: no Cloudflare token is available; validate only and write the job summary. `pull_request_target` is never used.
- **apply** on `push` to `main`: validate, snapshot, plan, fingerprint, compare with the merged PR's comment, apply managed, re-plan and fail on leftovers.
- **drift** on `schedule` and `workflow_dispatch`: read-only plan; one open issue per drifting zone, updated, closed when clean.
- CLI: `apply --expected-fingerprint <f>` and `plan --expect-no-changes`.
- `init` writes `.github/workflows/zonekeeper.yml` when absent, leaves an existing one alone, regenerates it with `--workflow`, and adds env lines for a credential the workflow does not have yet (moved from #8).
- `dist/action/index.js` is committed, and CI fails when it differs from a fresh build (pulled forward from #10).
- The template passes zizmor and actionlint in this repo's CI.
- Proven in a real run in the private sandbox repo (below).

## Non-goals

- npm publishing, the floating `v1` tag and the Marketplace listing stay in #10.
- The andrewconnell.com shadow and cutover stay in that repo's migration issue (#1334), after #9.
- No reusable workflow (locked decision: `init` writes an explicit workflow).
- No `expect-no-changes` Action input: the CLI flag covers the cutover, which can run it in a step before apply.

## Anti-goals

- The edit token on any job but apply.
- An apply that writes anything the reviewed comment's plan did not show.
- Trusting a fingerprint from a comment anyone but the workflow's own token wrote.
- Applying a zone file from any ref but `main`.
- New runtime dependencies for the Action.

## Approaches

1. **Plain `fetch`, bundled with esbuild. Chosen.** `src/action/` is a thin layer over the engine: it reads `INPUT_*`, writes the job summary and outputs to the files GitHub names, and calls the few REST endpoints it needs (comments, the PR for a commit, issues) with `fetch`. esbuild (a dev dependency) bundles it to `dist/action/index.js`. No new runtime dependencies, so #10's "minimal runtime dependencies" stays true and a tool holding DNS tokens carries less supply chain. Cost: about 100 lines of REST calls with tests.
1. **`@actions/core` and `@actions/github` (Octokit), bundled with ncc.** Conventional and typed, but a large dependency tree in every release and a bundle over 1 MB, for three endpoints. Rejected.
1. **The Action runs the CLI and wraps it.** One interface, but results round-trip through text, it is harder to test, and the fingerprint has to leave the process to be compared. Rejected.

Where the first real run happens:

1. **A private sandbox repo with a zone that can be broken. Chosen.** The only option that runs apply for real, including a fingerprint mismatch and `state: absent`, before the code touches a production zone. Reusable for every later release.
1. **andrewconnell.com shadow.** Easiest, but read-only: apply would first run on the production zone. Kept as the first real-world use, after #9.
1. **This repo's CI with a fake Cloudflare.** Tests the GitHub side only, and needs a configurable Cloudflare base URL, which a tool holding edit tokens should not ship. Rejected.

## Decided

### The sandbox

- Repo `andrewconnell/zonekeeper-sandbox`, private, default branch `main`. Created.
- Zone `andrewconnell.net`: a redirect domain, no MX. Secrets `ZONEKEEPER_DEFAULT_READ` and `ZONEKEEPER_DEFAULT_EDIT` are set (tokens scoped to that zone: DNS Read, DNS Edit).
- Its zone file comes from `zonekeeper init andrewconnell.net`, so every existing record is protected and is never written. Every scenario adds and removes its own records (TXT at `zk-test`, `zk-test-2`, …); the last scenario removes them with `state: absent`, leaving the zone as it was. Each apply's snapshot artifact is the backup.
- No sandbox data (zone file, zone id, plan output) is committed to this repo.
- Who runs it (call): the agent opens PRs, merges and dispatches in the sandbox with `gh`; the two dashboard edits (scenarios 3 and 5) are human checkpoints. Results go in the #9 PR body, without zone data.
- The edit secret moves into the sandbox's `zonekeeper-apply` environment, limited to `main`; this also shows whether a private repo on the user's plan allows the branch rule. If it does not, the repository secret stays.

### Where the edit token lives

The apply job always declares `environment: zonekeeper-apply`. Both storage choices then work with the same workflow:

- **Recommended:** the `_EDIT` secrets are environment secrets, and the environment's deployment branches are limited to `main`. A pull request branch cannot reach the edit token even by editing the workflow, because GitHub hands environment secrets only to jobs on an allowed branch.
- **Fallback:** the `_EDIT` secrets are repository secrets (a job with an environment still reads them). Anyone with write access could then read the token through an edited workflow on a branch; the security docs say so. This is for private repos on a plan without branch rules for environments.

GitHub creates the environment on the first run if it does not exist. `init` prints the recommended setup first: creating the environment with the `main` rule (`gh api` call) and `gh secret set --env zonekeeper-apply …`, then the fallback in one line. The `_READ` secrets stay repository secrets: the plan job on a pull request needs them.

### Plan comment

Order, per zone: what will be written (managed changes), then drift that will not be touched (protected, undeclared), then warnings and DNSSEC; the existing `renderMarkdown` already produces this. The comment is one per PR for all zones:

```markdown
<!-- zonekeeper:plan -->
## Zonekeeper plan

**2 managed changes** will be applied when this pull request merges.   ← or "No managed changes."

<renderMarkdown for each zone, headings demoted one level>

<sub>Fingerprint `zk1:<64 hex>` · zonekeeper 0.8.0 · <head sha 7></sub>
<!-- zonekeeper:fingerprint=zk1:<64 hex> -->
```

- `github-token` must be the workflow's own token (`${{ github.token }}`, the default). Call: trust is decided by the comment author `github-actions[bot]`, so a comment posted with another token could never be trusted; the Action detects a different token (its comment's author is not `github-actions[bot]`) and fails with that explanation instead of failing every merge later.
- Found by the `<!-- zonekeeper:plan -->` marker **and** authored by `github-actions[bot]` (the identity of the workflow's `GITHUB_TOKEN`); updated in place, never duplicated. Apply reads the fingerprint only from such a comment, and only when its last editor (GraphQL `IssueComment.editor`) is nobody or `github-actions[bot]`, so a fingerprint pasted into a comment, or edited into the bot's comment, by anyone else is ignored.
- A comment over GitHub's 65,536-character limit is truncated with a note pointing to the job summary, which holds the full plan; the fingerprint markers are always kept.

### Fingerprint

- `zk1:` + SHA-256 hex of a canonical JSON array of the managed actions (not `noop`) across every zone: `{zone, action, key, fields, desired, liveId, current}`, where `fields` is sorted, `desired` is the canonical declared value (`canonicalDeclared`) for create and update and absent for delete, `liveId` is the live record id for update and delete and absent for create, and `current` is the canonical live value (`canonicalLive`) for update and delete, so a dashboard edit to a record the plan writes changes the fingerprint. The array is sorted by zone, then key, then action. Object keys are written in a fixed order.
- Protected, undeclared and Cloudflare-owned items are excluded, so a dashboard change to an unmanaged record does not block an unrelated apply.
- `zk1` versions the canonical form: a future change to it bumps the prefix, and a mismatch on prefix reads "this plan was made by a different Zonekeeper version; open a new PR".
- One module, `src/engine/fingerprint.ts`, used by the CLI and the Action.

### Apply

Order is the founding design's, with one change: the whole run is planned first and applied from that plan, so what was compared is exactly what gets written.

1. Refuse unless `github.ref` is `refs/heads/main` (also for `workflow_dispatch`, so `allow-unreviewed` cannot apply another branch's zone files). Validate every zone; read every edit token.
1. Snapshot every zone (`listRecords`) to `$RUNNER_TEMP/zonekeeper-snapshots/<zone>.json`, then plan every zone from that list (no second read).
1. Fingerprint the plans. If there are no managed actions, stop successfully.
1. Find the PR for this push: `GET /repos/{owner}/{repo}/commits/{sha}/pulls`, the one whose `merge_commit_sha` is this sha. Read its plan comment's fingerprint. Mismatch: fail before writing and print both fingerprints, the current plan, and the two ways forward (call): if a dashboard edit caused it, undo the edit and re-run the job, which then matches; otherwise review the printed plan and run the workflow with `allow-unreviewed: true`. No PR or no comment: fail unless the run is `workflow_dispatch` with `allow-unreviewed: true`, which logs a warning naming the break-glass path.
1. Apply each zone's managed bucket from its plan (create, update, delete), then re-plan and fail if any managed action remains.

The snapshot artifact is uploaded by an `actions/upload-artifact` step after the Action step with `if: always()`, so it is uploaded whether the apply succeeded or failed. Call: the founding design says "upload before any write"; uploading from inside the Action needs the internal artifact API (or `@actions/artifact`), which approach 1 avoids. The files are written before any write; only a runner that dies mid-step loses them.

The CLI's `apply` gets the same structure (plan all, then apply), and `--expected-fingerprint <f>` fails before writing on a mismatch. Without the flag the CLI behaves as today. `plan --expect-no-changes` exits 1 when any zone has a managed action (an error, not drift's 2: the caller asserted there would be none).

### Forks and Dependabot

If the job has no Cloudflare token for any zone's credential, `plan` runs `validate` only, writes the job summary ("plan skipped: this run has no Cloudflare token, as on a fork or Dependabot pull request"), and succeeds. If it has some tokens but not all, it fails: that is a misconfigured secret, not a fork.

### Drift

- One issue per drifting zone, titled `Zonekeeper: drift in <zone>`, found by a body marker `<!-- zonekeeper:drift zone=<zone> -->` among open issues authored by `github-actions[bot]`. Created or updated with the current plan; closed with a comment when the zone is clean.
- "Drift" is `hasDrift`: any managed, protected or undeclared difference. An undeclared record keeps its zone's issue open until it is declared; that is intended (undeclared records are reported, never ignored).
- The job exits 0 whether or not there is drift; the issue is the signal.

### Workflow template

`init` writes `.github/workflows/zonekeeper.yml`, generated from one function in `src/engine/workflow.ts`:

- Triggers: `pull_request` (paths: zones folder and the workflow file), `push` to `main` (same paths), `schedule` (daily, a minute picked from the zone name so many repos do not fire at once), `workflow_dispatch` with an `allow-unreviewed` boolean.
- Top-level `permissions: contents: read`.
- `plan` job: `if: github.event_name == 'pull_request'`, `permissions: pull-requests: write`, env with each credential's `_READ` secret, `concurrency: zonekeeper-plan-${{ github.event.pull_request.number }}`, `cancel-in-progress: true`.
- `apply` job: `environment: zonekeeper-apply`; on push to `main`, and on `workflow_dispatch` only when `allow-unreviewed` is true; `permissions: pull-requests: read`; env with each credential's `_EDIT` secret only; `concurrency: zonekeeper-apply`, `cancel-in-progress: false`; then the upload-artifact step.
- `drift` job: on `schedule` and on `workflow_dispatch` without `allow-unreviewed`; `permissions: issues: write`; `_READ` secrets.
- Every checkout has `persist-credentials: false`. Third-party actions are pinned by full SHA with the version as a trailing comment (checkout and upload-artifact as this repo pins them). The Zonekeeper Action is pinned to the SHA of the tag `v<package version>`, which `init` resolves from GitHub's public API at run time; `--action-ref <40-hex sha>` overrides it (for the sandbox, before a release carries the Action). If the tag cannot be resolved and no override is given, `init` writes the zone file, skips the workflow and says why.
- Credentials: `init` collects the credentials named by every zone file in the folder plus the new one. With an existing workflow and no `--workflow`, it adds missing env lines to the three jobs by editing the YAML document (comments kept) and reports what it added; anything it cannot place (a job renamed or removed) is printed for the user to add by hand.
- `examples/.github/workflows/zonekeeper.yml` is the template generated for `example.com` with credential `default` and a placeholder SHA; a test asserts it matches the generator, and the zizmor and actionlint jobs lint it.

### Build

- `npm run build` keeps `tsc` for `dist/cli/` (the npm bin) and adds `esbuild` bundling `src/action/main.ts` to `dist/action/index.js` (ESM, platform node, target node24, with the `createRequire` banner `ajv` needs).
- `.gitignore` keeps ignoring `dist/` except `dist/action/`. `action.yml` at the root: `runs.using: node24`, `main: dist/action/index.js`.
- The TypeScript-only guard gets an `ALLOWLIST` entry for `dist/action/index.js` (reason: GitHub runs a JavaScript Action from committed JavaScript). The zone-id guard skips that file only if the bundle trips it.
- CI: a job builds and runs `git diff --exit-code dist/action`, failing when the committed bundle is stale.

### Module layout

```text
src/engine/fingerprint.ts   canonical managed actions and the zk1 hash
src/engine/workflow.ts      the workflow template and the env-line edit
src/action/main.ts          entry: read inputs, dispatch on command
src/action/github.ts        the REST calls, over an injected fetch
src/action/comment.ts       render, find and upsert the plan comment
src/action/drift.ts         find, update and close drift issues
src/action/runtime.ts       INPUT_*, GITHUB_* env, summary and output files
```

The Action reuses the CLI's validation, token reading and Cloudflare client; it does not shell out.

## Real-run scenarios (the sandbox)

Run after the suite is green, with the sandbox workflow pinned to the branch head:

1. `init andrewconnell.net` there; a PR with the zone file and workflow shows a plan comment with "No managed changes"; merging it applies nothing and succeeds.
1. A PR adding `zk-test` TXT (managed) shows one create; pushing a second commit updates the same comment; merging applies it and verifies.
1. A PR changing `zk-test`; before merging, edit `zk-test` in the dashboard; merging fails on the fingerprint mismatch and writes nothing.
1. `workflow_dispatch` with `allow-unreviewed: true` applies the drifted state back.
1. Run drift by hand after a dashboard edit to a protected record: an issue opens; undo the edit, run again: it closes.
1. A PR marking `zk-test` `state: absent`; merging deletes it. The zone matches its starting snapshot.

## Left to the builder

- The exact REST shapes and pagination of comments and issues (100 per page; the marker search pages until found).
- Job summary formatting.
- Test structure: the Action is unit-tested with an injected `fetch` for both Cloudflare and GitHub, at 100% coverage like the rest of `src/`.
