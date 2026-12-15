---
number: "0010"
title: Import covers only the record types the zone file can describe
status: Accepted
approval_date: 2026-12-15
---

# Import covers only the record types the zone file can describe

## Context

### Problem

A live zone can hold records the zone file schema cannot describe: types outside the supported set (PTR, TLSA, SSHFP, URI and others) or SVCB/HTTPS parameters the schema rejects (such as `dohpath`). `import` has to do something with them.

### Current State

- Supported types: A, AAAA, CNAME, MX, TXT, SRV, SVCB, HTTPS, CAA, NS, DS.
- A live record with no declaration lands in the undeclared bucket: reported in every plan, never written, never deleted (ADR 0001).

### Goals

1. `import` never changes the live zone and never writes a file that misdescribes a record.
1. The user can see what was left out.

### Constraints & Considerations

- Widening the schema is a separate change with its own diff, validation and apply work.

### Options Considered

**Option 1: Skip and list them**

- Summary: leave them out of the file and name each one in the output.
- Pros: no schema change; the records stay untouched and visible as undeclared.
- Cons: such a zone has no clean first plan; `plan --exit-code` exits 2.

**Option 2: Widen the schema to every Cloudflare type first**

- Summary: support every type before import ships.
- Pros: every zone imports cleanly.
- Cons: much larger change; each type needs normalization and diff rules.

**Option 3: Write them anyway, unvalidated**

- Summary: put them in the file as best-effort declarations.
- Pros: nothing left out.
- Cons: the file fails validation, so no command can run on it.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | 1 |
| Rationale | Safe by the existing model: undeclared records are reported and never written. Keeps #8 scoped. Decided with the user on 2026-12-14. |
| Rejected Alternatives | 2 is out of scope for #8; 3 produces unusable files. |
| Key Assumptions | Most zones use only supported types (andrewconnell.com does: 37 records, all supported). |
| Implementation Outline | `importLive` converts each record and runs the schema on it; anything outside the supported types, or that the schema rejects, goes in `skipped` and is printed by the CLI. |
| Approval | 2026-12-15 |

## Consequences

Positive Impacts:

- An imported file always validates its records against the schema.
- Skipped records are named, so nothing is silently dropped.

Trade-Offs:

- A zone with skipped records shows them as undeclared in every plan, and `plan --exit-code` exits 2 for it.

Risks & Mitigations:

- A conversion bug could surface as a skip rather than a failure; a round-trip test asserts nothing is skipped for every supported type.

Follow-Up Actions:

- Widen the schema to more record types in a later issue.

## References

- Design: [`docs/superpowers/specs/issue-008-20261214-import-promote-init-design.md`](../superpowers/specs/issue-008-20261214-import-promote-init-design.md)
- PR: [#28](https://github.com/andrewconnell/zonekeeper/pull/28)
- Issue: [#8](https://github.com/andrewconnell/zonekeeper/issues/8)
- Related: [ADR 0001](0001-three-state-record-safety-model.md)
