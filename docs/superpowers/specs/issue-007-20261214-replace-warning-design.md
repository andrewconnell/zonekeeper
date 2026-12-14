# Warn when a create sits beside an undeclared record in its group

- Issue: [#7](https://github.com/andrewconnell/zonekeeper/issues/7)
- Founding design: [Replacing a value in a multi-record group](issue-1333-20261212-zonekeeper-design.md#replacing-a-value-in-a-multi-record-group)

## Intent

Matching is on `(type, name)`, with payload matching inside a group that holds more than one record (apex TXT is the common case). Editing one value in such a group without marking the old one `state: absent` plans a `create` and leaves the old value undeclared, so both values stay live. Guessing a pairing could overwrite a third party's verification record, so the matching rule stays as it is. The plan warns the reviewer instead, before merge.

## Goals

- When a group has at least one managed `create` and at least one undeclared live record, the plan carries one warning for that group.
- The warning names every undeclared value in the group in full, so the reviewer can copy it into a `state: absent` declaration.
- The warning reaches the PR plan comment through the existing `plan.warnings` path (`renderMarkdown` header, and `--json`).

## Non-goals and anti-goals

- No change to matching or to any bucket's contents: the tests from #2 stay green unchanged.
- No warning for a protected (`managed: false`) create: it is never written, so it cannot leave two live values.
- No truncation of long values (DKIM keys): a shortened value cannot be pasted into the zone file.

## Approaches

1. **Post-pass in `buildPlan` that adds to `plan.warnings`. Chosen.** After the undeclared bucket is filled, group managed creates and undeclared items by `(type, name)` and warn where both are present. Reuses the warning rendering that already reaches the PR comment, and leaves the matching code alone.
1. **Warn inside the matching loop.** Rejected: it mixes the warning into the pairing logic the issue requires to stay unchanged.
1. **A new plan field or rendered section.** Rejected: more surface for the same reviewer-facing line; `plan.warnings` already exists for "things the reviewer should know that are not changes".

## Design

- In `src/engine/diff.ts`, after the undeclared loop, for each group key with one or more managed `create` items and one or more undeclared items, push one warning.
- Wording, values from the live record's `content` in inline code, comma-separated when there are several:

  ```text
  TXT @: a new value is created beside undeclared `"v=spf1 -all"`. Did you mean to replace it? Declare the old value with `managed: true` and `state: absent`.
  ```

- Tests in `test/engine/diff.test.ts` (ambiguous groups): warns in the edit case; lists every undeclared value; no warning with no create; no warning for a protected create; no warning when the undeclared record is in a different group. One `renderMarkdown` test shows the warning line in the rendered plan.

## Left to the builder

- Exact phrasing within the shape above.
