# Show the value of each change in the plan

- Issue: [#31](https://github.com/andrewconnell/zonekeeper/issues/31)

## Intent

A reviewer approves a plan comment, and apply writes only that plan ([ADR 0011](../../adrs/0011-apply-trusts-only-the-bot-posted-plan-fingerprint.md)). Today a plan line names the record and the changed fields but not the values, so the reviewer must read the zone file diff to know what gets written. The plan must show the values.

## Goals

- A create shows the declared value: content (or `data`), TTL, proxied, priority, comment and tags when declared.
- An update shows each changed field as `live → declared`.
- A delete shows the live value it removes.
- Protected and undeclared lines get the same detail, because a drift report is also read by a person.
- The plan comment and the drift issue shorten long values. The CLI shows them in full.

## Non-goals

- No change to the fingerprint. It hashes the plan, not the rendered text, so shortening a value cannot change it.
- No change to the JSON output: it already carries the declared and live records.

## Design

- `renderMarkdown(plan, zone, options?)` in `src/engine/render.ts` takes `{ maxValue?: number }`. Each non-noop line gets indented sub-bullets, one per value.
- Values are shown in code spans built by the backtick-safe `codeSpan` helper (moved from `diff.ts` to `render.ts` and shared). Line breaks in a value show as `\n`, so a value cannot break out of its bullet.
- A `data` payload shows as sorted `key=value` pairs with JSON values, and tags as a JSON array, so a value holding `=`, a space or a comma cannot pass for another. TTL `1` shows as `auto`. A top-level `priority` shows, and is compared, only on MX, the one type apply sends it for. Bidi controls and zero-width characters show as `\u` escapes. A field one side does not have, such as a comment added by the zone file, shows as `_none_`.
- A value longer than `maxValue` keeps its start and end, joined by `…`, followed by its full length, for example `` `v=DKIM1; k=rsa; p=MIIBIjAN…IDAQAB` (410 chars) ``.
- The plan comment and the drift issue pass `maxValue: 120`. The CLI and the job summary pass nothing.
- The plan comment and the drift issue escape `<` as `&lt;` everywhere except inside code spans, found within one line as CommonMark finds them. A value shows as written, and no zone-file text can open an HTML comment or forge the fingerprint marker, which must end the body. A span the scanner misses is escaped, which can only look wrong, never hide anything.

## Approaches

1. **Sub-bullets under each line (chosen).** One value per line reads well in a comment and in a terminal, and a long value does not stretch the line that names the action.
1. A table per zone. Tables need escaping of `|` and do not hold multi-field updates well.
1. A collapsible `<details>` block per record. It hides the values the review is about.

## Left to the builder

- The exact shortening split (start and end lengths).
