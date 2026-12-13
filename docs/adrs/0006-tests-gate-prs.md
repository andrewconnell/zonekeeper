---
number: "0006"
title: Tests gate every pull request
status: Accepted
approval_date: 2026-12-12
---

# Tests gate every pull request

## Context

### Problem

A change must not reach `main`, and so a release, without passing the package tests and the repo guards. A test workflow that is path-filtered or that skips a package can report success without having run.

### Current State

- One package, compiled with `tsc`, published to npm and run as a JavaScript Action on `node24`. The CLI supports Node 22.18+ and 24.2+.
- Repo guards in `scripts/` run with `node --test`.

### Goals

1. Every PR runs the package tests with a coverage floor, on every supported Node line.
1. Every PR runs the guards, actionlint, zizmor and the lockfile check.
1. The ruleset requires check names that are always reported.

### Constraints & Considerations

- A required check that is never reported (a path-filtered workflow, a renamed matrix leg) blocks every merge.
- Matrix leg names change with the matrix, so they cannot be required.

### Options Considered

**Option 1: two unfiltered PR workflows with stable roll-up names (chosen).**

- Summary: `test-package.yml` runs a Node 22/24 matrix and a `package-tests` roll-up; `test-scripts.yml` runs the guards, actionlint, zizmor and the lockfile check.
- Pros: five stable check names; nothing merges untested.
- Cons: every PR pays for the full run, which is small for one package.

**Option 2: path-filtered test workflows.**

- Summary: run only when source paths change.
- Pros: fewer runs.
- Cons: a filtered workflow never reports, so it cannot be a required check.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | Required checks must always report, and one package is cheap to test in full |
| Rejected Alternatives | Option 2: unreportable required checks |
| Key Assumptions | The package stays small enough to test in full on every PR |
| Implementation Outline | `test-package.yml` (`typecheck`, `build`, bin smoke test, `test:coverage` at 100% on Node 22.x and 24.x, roll-up `package-tests`), `test-scripts.yml`, the `Lockdown main` ruleset |
| Approval | 2026-12-12 |

The required checks, matched by job display name: `Run scripts/ unit tests`, `Lint workflows with actionlint`, `Audit workflows with zizmor`, `Verify workflow lockfile`, `package-tests`. Pushes to `main` run the same workflows, `test-package.yml` path-filtered to the package's inputs.

## Consequences

Positive Impacts:

- A coverage drop, a type error, a broken bin or a guard failure fails the PR.

Trade-Offs:

- Renaming a required job means updating the ruleset in the same PR.

Risks & Mitigations:

- A renamed job leaves a required check pending forever → the note in `docs/build-code-release.md` beside the ruleset JSON.

Follow-Up Actions:

- #10 adds the `dist/` freshness check to `test-package.yml`.

## References

- PR: [#13](https://github.com/andrewconnell/zonekeeper/pull/13)
- Release process: [`docs/build-code-release.md`](../build-code-release.md)
