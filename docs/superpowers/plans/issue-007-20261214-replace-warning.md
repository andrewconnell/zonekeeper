# Replace warning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Warn in the plan when a managed `create` shares a `(type, name)` group with an undeclared live record.

**Architecture:** A post-pass at the end of `buildPlan` in `src/engine/diff.ts` pushes one string per affected group onto `plan.warnings`. Matching and bucket contents are untouched; `renderMarkdown` already prints warnings in the header, which is what the PR comment posts.

**Tech Stack:** TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/issue-007-20261214-replace-warning-design.md`

## Global Constraints

- Existing tests in `test/engine/diff.test.ts` stay unchanged and green.
- Coverage stays at 100% (`npm run test:coverage`).
- Values are printed in full, never truncated.
- Only `managed: true` creates trigger the warning.
- Fixtures use `example.com` data only.

## Review Focus

- Several undeclared values in one group: one warning naming all of them, not one warning each.
- Several creates in one group: still one warning for the group.
- A create in group A and an undeclared record in group B: no warning.
- A protected create beside an undeclared record: no warning.
- A Cloudflare-owned group: never reaches the post-pass (owned records are not undeclared; owned declarations are skipped), so no replace warning.

---

### Task 1: Replace warning in `buildPlan`

**Files:**
- Modify: `src/engine/diff.ts` (after the undeclared loop, before `return plan`)
- Test: `test/engine/diff.test.ts` (inside `describe('buildPlan — ambiguous (type, name) groups')`)
- Test: `test/engine/render.test.ts`

**Interfaces:**
- Produces: strings on `plan.warnings`, shape below. No new exports.

- [ ] **Step 1: Write the failing tests** in the ambiguous-groups `describe`, reusing its `txt` and `liveTxt` helpers:
  - `warns when a create sits beside an undeclared record`: `zoneWith([txt('one'), txt('three')])` vs `[liveTxt('a','one'), liveTxt('b','two')]` → `plan.warnings` equals `` ['TXT @: a new value is created beside undeclared `two`. Did you mean to replace it? Declare the old value with `managed: true` and `state: absent`.'] ``.
  - `names every undeclared value in the group once`: declared `[txt('three'), txt('four')]` vs live `[liveTxt('a','one'), liveTxt('b','two')]` → exactly one warning, containing `` `one`, `two` ``.
  - `does not warn without a create`: declared `[txt('one')]` vs live `[liveTxt('a','one'), liveTxt('b','two')]` → `plan.warnings` equals `[]`.
  - `does not warn for a protected create`: declared `[txt('one'), txt('three', { managed: false, protected: 'vendor' })]` vs the edit-case live → `[]`.
  - `does not warn across groups`: declared `[declaredA()]` (create; no live A) vs live `[liveTxt('b','two')]` → `[]`.
  - In `test/engine/render.test.ts`: `renderMarkdown(buildPlan(<edit case>), 'example.com')` contains `` '> ⚠️ TXT @: a new value is created beside undeclared `two`' ``.

- [ ] **Step 2: Run** `npx vitest run test/engine/diff.test.ts test/engine/render.test.ts` — expected: the new warn tests FAIL, the no-warn tests pass.

- [ ] **Step 3: Implement** the post-pass in `buildPlan`: collect group keys of `plan.managed` items with `action === 'create'` (key from `canonicalDeclared(item.declared!, zone.zone)`), collect undeclared `live` records by `groupKey(record.type, record.name)`, and for each group in both, push `` `${label}: a new value is created beside undeclared ${values}. Did you mean to replace ${it|them}? Declare the old value${s} with \`managed: true\` and \`state: absent\`.` `` where `values` is each `live.content` in backticks joined by `, `. Use `it`/`value` for one, `them`/`values` for several.

- [ ] **Step 4: Run** `npm run typecheck && npm run test:coverage` — expected: all pass, 100% coverage.

- [ ] **Step 5: Commit**

```bash
git add src/engine/diff.ts test/engine/diff.test.ts test/engine/render.test.ts
git commit  # feat(engine): warn on create beside undeclared; footer: closes #7
```
