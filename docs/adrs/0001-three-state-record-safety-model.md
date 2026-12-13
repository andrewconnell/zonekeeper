---
number: "0001"
title: Three-state record safety model with deletion only by explicit state
status: Accepted
approval_date: 2026-12-12
---

# Three-state record safety model with deletion only by explicit state

## Context

### Problem

Zonekeeper writes to live DNS zones that often carry mail, domain verification and other third-party records. The audience already runs DNS on Cloudflare and is wary of giving a tool write access to such a zone. A DNS-as-code tool that treats the zone file as the whole truth deletes every live record the file omits. One forgotten line then takes down a domain's mail.

### Current State

- `infra/cf-dns` in andrewconnell.com manages one zone this way today and has run against a production mail domain. Zonekeeper ports its engine and tests (#2).
- DNSControl, OctoDNS and the Terraform Cloudflare provider all reconcile toward the file: a live record that is not declared is a candidate for deletion, mitigated by ignore lists or provider-specific flags.

### Goals

1. Zonekeeper cannot change a record the user has not explicitly handed it.
1. Nothing is ever deleted by omission.
1. An apply does exactly what the reviewed plan showed, and nothing else.

### Constraints & Considerations

- Import must produce a zone file whose first plan shows no changes and which cannot write anything until the user opts records in.
- Cloudflare creates some records itself (Workers custom domains) and marks them read-only in the API.
- A rotation done in the dashboard (DKIM, verification records) must not block an unrelated apply.

### Options Considered

**Option 1: reconcile toward the file, with an ignore list.**

- Summary: the file is the desired state; undeclared live records are deleted unless ignored.
- Pros: familiar from DNSControl, OctoDNS and Terraform; the file fully describes the zone.
- Cons: deletion by omission is the default; safety depends on maintaining the ignore list.

**Option 2: a single `managed` flag.**

- Summary: records are managed or not; unmanaged ones are left alone.
- Pros: simple.
- Cons: records left alone carry no reason, so a reviewer cannot tell a deliberate hands-off (mail) from an oversight, and an import cannot say which records were reviewed.

**Option 3: three states plus Cloudflare-owned, deletion only by `state: absent` (chosen).**

- Summary: every live record falls in exactly one bucket, and only one bucket is ever written.
- Pros: the write surface is exactly the records marked `managed: true`; every hands-off record says why; deletion is always visible in the diff that requests it.
- Cons: a zone file is longer than the desired state alone; replacing a value in a multi-record group takes two entries (old one `state: absent`, new one added).

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 3 |
| Rationale | Caution is the product. The pitch is literal: Zonekeeper cannot change anything you have not handed it, and it shows you what it will do before it does it. |
| Rejected Alternatives | Option 1 deletes by omission; Option 2 loses the reason a record is hands-off |
| Key Assumptions | One owning repo per zone; Cloudflare marks the records it owns as read-only in the API (confirmed against a live zone in #6) |
| Implementation Outline | Engine port (#2), Cloudflare-owned bucket (#6), replace warning (#7), import and promote (#8), reviewed-plan fingerprint in the Action (#9) |
| Approval | 2026-12-12 |

The buckets:

| Bucket | Source | Written? |
| --- | --- | --- |
| Managed | declared `managed: true` | Yes: create, update, or delete (`state: absent` only) |
| Protected | declared `managed: false`, with a non-empty `protected:` reason | Never. Differences are reported. |
| Undeclared | live record with no declaration | Never. Reported, never deleted. |
| Cloudflare-owned | live record the API marks read-only | Never. Listed once as information, never counted as drift. |

The rules:

- **`apply` reads only the managed bucket.** That is the enforcement point; no other code path writes.
- **Deletion only by `state: absent`,** and `state: absent` is valid only on a `managed: true` record (schema rule).
- **A protected record needs a reason.** `import` writes a specific reason for records it recognises (mail, SPF, DMARC, DKIM, verification) and `imported, not yet reviewed` for everything else.
- **Apply equals the reviewed plan.** The plan comment on the pull request carries a fingerprint of the managed actions; the apply on `main` recomputes it and fails before writing when the two differ. Protected and undeclared differences are not part of the fingerprint.
- **Matching never guesses.** Records match on `(type, name)`, then on payload inside a multi-record group. When a managed create sits beside an undeclared record in its group, the plan warns instead of pairing them.

## Consequences

Positive Impacts:

- A bug outside `apply`'s managed-bucket loop cannot write to DNS.
- An imported zone is inert until a reviewed PR promotes records.
- A reviewer sees every deletion as a `state: absent` line in the diff.

Trade-Offs:

- Zone files list records Zonekeeper never touches.
- Replacing a value in a multi-record group takes two edits.

Risks & Mitigations:

- A user expects deletion by omission and is surprised that a removed line deletes nothing → the README's "three states" section and the plan's undeclared list make the behaviour visible.
- A case variant of a protected name escapes protection → validation rejects uppercase names.

Follow-Up Actions:

- Each engine issue (#2 to #9) keeps `apply` reading only the managed bucket and tests it.

## References

- PR: [#13](https://github.com/andrewconnell/zonekeeper/pull/13)
- Design: [`docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md`](../superpowers/specs/issue-1333-20261212-zonekeeper-design.md), *Record states and plan buckets*, *Import*, *The Action*
- Issue: [#1](https://github.com/andrewconnell/zonekeeper/issues/1)
