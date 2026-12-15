---
number: "0009"
title: Promote edits the zone file's YAML tokens in place
status: Accepted
approval_date: 2026-12-15
---

# Promote edits the zone file's YAML tokens in place

## Context

### Problem

`zonekeeper promote` changes records in a file the user has reviewed and annotated by hand. The pull request diff of that change is how a reviewer sees what was handed to Zonekeeper. If promote rewrites anything beyond the flipped records, the diff stops showing only the decision being made.

### Current State

- Zone files are YAML, parsed with the `yaml` library.
- `import` writes new files through the library's Document API (`writeZone`).
- A promote flip sets `managed: true` and removes the `protected` key.

### Goals

1. A promote diff shows only the flipped records.
1. Comments the user wrote, including the reason beside or above `protected`, survive.

### Constraints & Considerations

- Users hand-edit zone files in any valid YAML style: zero-indent lists, flow maps, folded scalars, aligned comments, CRLF line endings.
- The edited file must still pass the same validation as every other command.

### Options Considered

**Option 1: Regenerate the file from parsed data**

- Summary: parse to plain objects, flip, write with `writeZone`.
- Pros: simple.
- Cons: drops every comment and all hand layout.

**Option 2: Edit the parsed `Document` (AST) and re-serialize it**

- Summary: flip nodes in the AST, then `doc.toString()`.
- Pros: keeps comments.
- Cons: re-emits the whole file in the library's style: list indentation, flow spacing, folded scalars and line endings change on records that were not touched. Found in the #8 final review.

**Option 3: Edit the CST (token stream) and stringify it**

- Summary: set the `managed` scalar's source to `true`, remove the `protected` pair's tokens, move its comment tokens onto `managed`; every other token keeps its source bytes.
- Pros: byte-for-byte preservation of everything not flipped.
- Cons: token-level code needs care for edge placements (first key, flow maps).

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | 3 |
| Rationale | The reviewable diff is the product; only token-level edits keep it to the flipped lines. |
| Rejected Alternatives | 1 loses comments; 2 rewrites untouched layout. |
| Key Assumptions | The file is validated before the edit, so every key is a scalar and `records` is a list of maps. |
| Implementation Outline | `src/engine/promote.ts`: the AST selects records, the CST is edited and stringified; the result is validated before it is written. |
| Approval | 2026-12-15 |

## Consequences

Positive Impacts:

- A promote changes only the flipped lines, in any valid style the user wrote.
- Comments above `protected` move above `managed`; a comment beside it moves beside `managed`.

Trade-Offs:

- When `managed` is a record's first key, comment lines from above `protected` land on the line below `managed` instead of above the `- `.

Risks & Mitigations:

- CST edge cases: tests compare whole files byte for byte, including a CRLF, zero-indent, flow-map and folded-scalar fixture.

Follow-Up Actions:

- Any later command that edits zone files in place uses the same approach.

## References

- Design: [`docs/superpowers/specs/issue-008-20261214-import-promote-init-design.md`](../superpowers/specs/issue-008-20261214-import-promote-init-design.md)
- PR: [#28](https://github.com/andrewconnell/zonekeeper/pull/28)
- Issue: [#8](https://github.com/andrewconnell/zonekeeper/issues/8)
- Related: [ADR 0001](0001-three-state-record-safety-model.md)
