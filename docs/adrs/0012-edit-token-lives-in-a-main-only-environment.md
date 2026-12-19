---
number: "0012"
title: The edit token lives in a main-only environment, and the Action bundle is committed
status: Accepted
approval_date: 2026-12-19
---

# The edit token lives in a main-only environment, and the Action bundle is committed

## Context

### Problem

The workflow `zonekeeper init` writes needs two Cloudflare tokens: one that reads DNS (plan, drift) and one that edits it (apply). A repository secret is readable by any workflow run that names it, including a workflow file edited on a feature branch. The edit token must be reachable only from `main`.

The Action also has to run from a pinned commit with no install step, so its code and dependencies must be in the repository at that commit.

### Current State

- Credentials are named per zone file: `ZONEKEEPER_<CREDENTIAL>_READ` and `ZONEKEEPER_<CREDENTIAL>_EDIT`.
- `dist/` is built by `tsc` and was git-ignored (ADR 0005).
- Every workflow job asks for least privilege (ADR 0007).

### Goals

1. The edit token cannot be read by a workflow running on any branch but `main`.
1. One generated workflow that works for public and private repositories on any plan.
1. The Action runs from a commit SHA with nothing to install.

### Constraints & Considerations

- Environment branch rules on a private repository depend on the GitHub plan. On 2026-12-19 a private sandbox repository on the owner's plan accepted them and the apply job ran in the environment.
- The plan job on a pull request needs the read token, so the read token cannot be limited to `main`.
- A committed bundle must match the sources, or a reviewer reads one thing and the runner executes another.

### Options Considered

**Option 1: Environment `zonekeeper-apply`, always declared, limited to `main`**

- Summary: the apply job declares `environment: zonekeeper-apply`; the edit secret is stored there; the read secret stays a repository secret.
- Pros: a workflow on another branch cannot enter the environment, so cannot read the edit token. An environment secret overrides a repository secret of the same name, so a repository with no environment rules still works with a repository secret.
- Cons: setup has more steps; a plan without environment branch rules falls back to the weaker repository secret.

**Option 2: Repository secrets only**

- Summary: both tokens as repository secrets.
- Pros: simplest setup.
- Cons: any branch's workflow can read the edit token.

**Option 3: Make the environment optional in the generated workflow**

- Summary: `init` asks which storage to use and writes the workflow to match.
- Pros: no environment declared when unused.
- Cons: two workflow shapes to test and document; switching later means editing the workflow.

For the bundle: commit `dist/action/index.js` built by esbuild (chosen), against running `tsc` output with `node_modules` committed, or a composite action that runs `npm ci` on every job.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | 1, with a committed esbuild bundle |
| Rationale | One workflow shape covers both storage choices: the environment is always declared, and the secret's location decides how safe it is. A single bundled file runs from a SHA with no install and no `node_modules` in the repository. |
| Rejected Alternatives | 2 exposes the edit token to every branch; 3 doubles the workflow shapes. Committed `node_modules` is large and noisy; `npm ci` per job is slow and pulls the registry into every run. |
| Key Assumptions | Consumers can create an environment through the API (`init` prints the `gh api` commands). |
| Implementation Outline | `src/engine/workflow.ts` renders the workflow with `environment: zonekeeper-apply` on the apply job; `init` prints the environment, branch-policy and secret commands, then the repository-secret fallback. `scripts/bundle-action.mts` builds `dist/action/index.js` (ESM, node24); `npm run build` runs it; the Node 24 leg of `test-package.yml` fails when the committed bundle differs from a fresh build, and smoke-tests it. |
| Approval | 2026-12-19 |

## Consequences

Positive Impacts:

- On a repository with environment rules, a workflow edited on any branch cannot read the edit token.
- The read token stays usable on pull requests from the same repository.
- `uses: andrewconnell/zonekeeper@<sha>` runs with nothing to install; the bundle a reviewer sees is the one CI proved matches the sources.

Trade-Offs:

- Setup is longer: an environment, a branch policy and two secrets.
- A private repository on a plan without environment branch rules keeps the edit token as a repository secret, readable from any branch; `init` and the README say so.
- Every source change that reaches the Action also changes `dist/action/index.js` in the diff.

Risks & Mitigations:

- A stale bundle: CI fails the required `package-tests` check when the committed bundle differs from a fresh build.
- A deterministic build is assumed: esbuild is pinned to an exact version in `devDependencies`.

Follow-Up Actions:

- Packaging and the Marketplace listing ([#10](https://github.com/andrewconnell/zonekeeper/issues/10)) decide what else under `dist/` is published.

## References

- Design: [`docs/superpowers/specs/issue-009-20261219-action-design.md`](../superpowers/specs/issue-009-20261219-action-design.md)
- PR: [#30](https://github.com/andrewconnell/zonekeeper/pull/30)
- Issue: [#9](https://github.com/andrewconnell/zonekeeper/issues/9)
- Related: [ADR 0005](0005-repository-code-is-typescript-only.md), [ADR 0007](0007-least-privilege-workflows-and-zizmor.md), [ADR 0011](0011-apply-trusts-only-the-bot-posted-plan-fingerprint.md)
