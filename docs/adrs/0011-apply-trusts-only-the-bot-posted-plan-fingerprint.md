---
number: "0011"
title: Apply trusts only the plan fingerprint the bot posted on the merged pull request
status: Accepted
approval_date: 2026-12-19
---

# Apply trusts only the plan fingerprint the bot posted on the merged pull request

## Context

### Problem

ADR 0001 promises that the merge applies only the plan a reviewer saw. Between the review and the merge, the live zone or the zone file can change: a dashboard edit, a later push, a second merge. The apply job needs a way to know what was reviewed, and that record must be one a contributor cannot forge.

### Current State

- The engine plans each zone into managed, protected, undeclared and Cloudflare-owned items (ADR 0001).
- The Action is a JavaScript Action in the same package as the CLI (ADR 0003). It has no hosted component and no GitHub App (ADR 0002).
- The plan job runs on pull requests with a read token and `pull-requests: write`; the apply job runs on pushes to `main` with an edit token.

### Goals

1. Apply writes only when the plan it computes now is the plan a reviewer saw.
1. A mismatch writes nothing and says how to recover.
1. No hosted service and no state outside GitHub.

### Constraints & Considerations

- Anyone who can comment on a pull request can post text that looks like a plan comment.
- A comment can be edited after it is posted, by the author or a maintainer.
- Zone-file text (a protected reason, a comment) appears inside the plan comment.
- The Action bundle runs from the commit a consumer pins; it cannot run `npm install`.

### Options Considered

**Option 1: Fingerprint in a bot comment, checked at apply**

- Summary: the plan job posts one comment with a `zk1:` SHA-256 of the managed actions; apply finds the merged PR, reads that comment and compares.
- Pros: state lives in the PR, visible to the reviewer; no extra service; works for any merge method.
- Cons: trust rests on who posted and last edited the comment, so both must be checked.

**Option 2: Commit status or check run carrying the fingerprint**

- Summary: the plan job writes the fingerprint into a status on the PR head.
- Pros: not editable by commenters.
- Cons: the status sits on the PR head, not the merge commit; a squash or rebase merge loses the link, and statuses are not shown as a reviewable plan.

**Option 3: Artifact from the plan run**

- Summary: apply downloads the plan run's artifact.
- Pros: exact plan, not a hash.
- Cons: artifacts expire, need `actions: read` across runs, and are not what the reviewer looked at.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | 1 |
| Rationale | The reviewer reads the comment, so the comment is the review record. Checking its author and its last editor makes it unforgeable by commenters. |
| Rejected Alternatives | 2 breaks on squash merges; 3 expires and is not what was reviewed. |
| Key Assumptions | The plan job runs with the workflow's own token (`github.token`), so the comment is posted as `github-actions[bot]`. |
| Implementation Outline | `src/engine/fingerprint.ts` hashes the managed non-noop actions with each live value; `src/action/comment.ts` writes and reads the comment; `src/action/main.ts` runs the apply checks; `applyPlanned` applies exactly the compared plan, then re-plans and verifies. |
| Approval | 2026-12-19 |

The rules:

- **Fingerprint:** `zk1:` plus SHA-256 of a canonical JSON array, one entry per managed change across all zones: zone, action, key, changed fields, desired value, live record id and current live value. Entries are sorted on their whole JSON. Including the current live value means a dashboard edit to a managed record with a pending update changes the fingerprint.
- **Which comment:** the newest comment on the PR with the plan marker, authored by `github-actions[bot]`, and whose last editor (GraphQL `IssueComment.editor`) is none or the bot. GraphQL names a bot without its `[bot]` suffix, so the check restores the suffix from `__typename: Bot`; a user account named `github-actions` does not pass.
- **Where the fingerprint is read:** only from a marker that ends the comment body. `<` in zone-file text is escaped, so a protected reason cannot forge the marker or hide the rest of the plan.
- **Which PR:** the PR from `GET /commits/{sha}/pulls` whose `merge_commit_sha` is the pushed commit. No such PR, no trusted comment, or a different fingerprint fails the job before any write.
- **Apply:** runs only on `refs/heads/main`, checked before any token is read. It snapshots each zone, plans from the snapshot, compares, and with no managed change exits 0 without looking for a PR.
- **Break-glass:** `workflow_dispatch` with `allow-unreviewed: true` skips the PR lookup, logs a `::warning::` and applies the current plan.

## Consequences

Positive Impacts:

- A dashboard edit, a later push or a second merge after review stops the apply with nothing written (shown in the sandbox run on 2026-12-19).
- The review record is the comment the reviewer read, edited in place on each push.
- No service, App or stored state beyond the PR.

Trade-Offs:

- A merged fork PR with managed changes has no bot comment (the plan job has no secrets on fork PRs), so it needs break-glass.
- If three PRs merge in quick succession, GitHub cancels the middle pending apply; the next apply then fails on a mismatch and needs a re-run or break-glass.
- Anyone who can start the workflow by hand can apply without review. Branch rules on the `zonekeeper-apply` environment (ADR 0012) bound who that is.

Risks & Mitigations:

- A consumer passes a personal token as `github-token`: the plan job refuses to post as anyone but the bot, so apply never trusts a comment it cannot verify.
- The fingerprint format changes: the `zk1:` prefix versions it, so an old comment mismatches rather than matching wrongly.

Follow-Up Actions:

- Show the value of each create and update in the plan comment.

## References

- Design: [`docs/superpowers/specs/issue-009-20261219-action-design.md`](../superpowers/specs/issue-009-20261219-action-design.md)
- PR: [#30](https://github.com/andrewconnell/zonekeeper/pull/30)
- Issue: [#9](https://github.com/andrewconnell/zonekeeper/issues/9)
- Related: [ADR 0001](0001-three-state-record-safety-model.md), [ADR 0002](0002-cloudflare-only-no-hosted-infrastructure.md), [ADR 0012](0012-edit-token-lives-in-a-main-only-environment.md)
