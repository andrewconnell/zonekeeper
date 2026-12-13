# Port the cf-dns engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port `infra/cf-dns` (andrewconnell.com, last changed `70597242f`) into `src/engine/` with its tests, scrubbed to `example.com` data, plus the JSON Schema, file-and-line validation diagnostics with GitHub annotations, and a `zonekeeper validate` command.

**Architecture:** A faithful port first: same modules, same behaviour, same three buckets. The only generalisations are the ones issue #2 asks for: lowercase-name validation, positioned diagnostics, and one module for every Cloudflare call. Everything later issues change (multi-zone, credentials, `checks.mail`, `PATCH`, SVCB params) stays as cf-dns had it so those issues land on a green suite.

**Tech Stack:** TypeScript 7 (`nodenext`, erasable syntax only), Vitest 5 with a 100% coverage floor, `ajv` 8 (schema), `yaml` 2 (parsing with source positions).

**Spec:** `docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md`; issue #2.

## Global Constraints

- Three-state model exactly: managed (written), protected (`managed: false` plus required non-empty `protected:`, never written), undeclared (reported, never deleted).
- Deletion only through `state: absent` on a managed record. `applyPlan` reads only `plan.managed`.
- Record names are lowercase; validation rejects uppercase.
- No zone IDs, real names or values from the source zone. Fixtures use `example.com`; the zone ID is the spec's placeholder `0123456789abcdef0123456789abcdef`.
- Every Cloudflare API call lives in `src/engine/cloudflare.ts`.
- Runtime dependencies: `ajv`, `yaml`. Nothing else.
- Erasable syntax only: no constructor parameter properties (cf-dns's `CloudflareDns` uses them).
- Imports name the `.ts` file.

## Review Focus

1. A YAML syntax error must surface as a positioned diagnostic, not a stack trace.
1. Schema errors from `if`/`then` must not double-report (`must match "then" schema` noise next to the real `required` error).
1. A diagnostic whose path no longer exists in the document (a missing key) must still get a line: the nearest existing ancestor's.
1. Annotation escaping: a message or path with `%`, newline, `:` or `,` must not break the `::error` command.
1. A post-apply re-plan with leftovers must fail loudly, naming each leftover.

---

### Task 1: types, normalise, diff

**Files:** create `src/engine/{types,normalize,diff}.ts`, `test/engine/{types,normalize,diff}.test.ts`.

- [ ] Port the three test files with `example.com` data and `.ts` imports; run, watch them fail on the missing modules.
- [ ] Port the three modules. Undeclared reason text: `live record is not declared in the zone file`.
- [ ] Tests pass; commit `feat(engine): port record model, normalisation and diff`.

### Task 2: apply, Cloudflare client, apply-and-verify

**Files:** create `src/engine/{apply,cloudflare,reconcile}.ts`, `test/engine/{apply,cloudflare,reconcile,boundary}.test.ts`.

**Interfaces:**
- `interface DnsApi { listRecords(): Promise<LiveRecord[]>; createRecord(body: object): Promise<LiveRecord>; updateRecord(id: string, body: object): Promise<LiveRecord>; deleteRecord(id: string): Promise<void> }`, in `types.ts`.
- `class CloudflareDns implements DnsApi` with `constructor(zoneId: string, token: string, fetchImpl?: typeof fetch)` as explicit fields.
- `applyPlan(plan, api: DnsApi, zone: string): Promise<ApplyResult>`.
- `applyAndVerify(zone: ZoneFile, api: DnsApi): Promise<{ plan: Plan; result: ApplyResult }>`: list, plan, apply, re-list, re-plan; throws `Error` listing `- <action> <key>` per managed leftover. This is cf-dns's `cli.ts` apply body, moved into the engine so it is testable.
- `readToken` is dropped: #3 defines credentials.

- [ ] Port apply and Cloudflare tests; add reconcile tests (clean run; leftover after a write that did not take fails naming the key) and a boundary test (no file under `src/` except `cloudflare.ts` contains `api.cloudflare.com` or calls `fetch(`).
- [ ] Implement; tests pass; commit `feat(engine): port apply and the Cloudflare client`.

### Task 3: plan rendering

**Files:** create `src/engine/render.ts`, `test/engine/render.test.ts`.

- [ ] Port; replace `zone.yaml` and `docs/dns-runbook.md` mentions with "the zone file" and "by hand in Cloudflare".
- [ ] Tests pass; commit `feat(engine): port plan rendering`.

### Task 4: schema, loading with positions, validation diagnostics

**Files:** create `schema/zone.schema.json`, `src/engine/{zone-file,validate,diagnostics}.ts`, tests and `test/fixtures/{valid-zone,invalid-zone,bad-yaml}.yaml`.

**Interfaces:**
- `interface Diagnostic { file: string; line: number; column: number; message: string }`
- `type PathSegment = string | number`; `interface Problem { path: PathSegment[]; message: string }`
- `loadZoneFile(path): LoadedZone | Diagnostic[]` where `LoadedZone = { file: string; data: unknown; locate(path: PathSegment[]): { line: number; column: number } }`. Unreadable file throws with the path; YAML syntax errors return diagnostics.
- `validateSchema(data: unknown): Problem[]` (drops `if` keyword errors; message `<dotted path>: <ajv message>`).
- `checkInvariants(zone: ZoneFile): Problem[]`: cf-dns's invariants (exactly one MX stays until #3), plus lowercase names.
- `validateZone(loaded: LoadedZone): Diagnostic[]`: schema first, then invariants, each located.
- `formatDiagnostic(d): string` → `file:line:column: message`; `githubAnnotation(d): string` → `::error file=…,line=…,col=…::…`, escaped per the Actions toolkit.
- Schema `$id` is the spec's stable URL; `zoneId` stays required until #3.

- [ ] Port schema and zone-file tests, port invariant tests on `Problem.message`; add tests for line numbers, YAML errors, `if` noise, missing-key fallback, lowercase names, escaping. Watch them fail.
- [ ] Implement; tests pass; commit `feat(engine): validate zone files with file and line`.

### Task 5: `zonekeeper validate`

**Files:** modify `src/cli/main.ts`, `src/cli/bin.ts`, `test/cli/main.test.ts`.

- `run(argv, io)` gains `env` in `Io`. `validate <file>…`: prints `✔ <file> is valid` per clean file; diagnostics as `formatDiagnostic` lines on stderr, plus `githubAnnotation` lines on stdout when `env.GITHUB_ACTIONS === 'true'`; exit 1 on any diagnostic or missing file argument.
- Other commands keep the "unknown command" path, reworded: `plan`, `apply` and `snapshot` arrive with #3.

- [ ] Tests first; implement; commit `feat(cli): add validate`.

### Task 6: package and docs

- [ ] `files` adds `schema`; `package-contents` guard requires `schema/zone.schema.json` and `dist/engine/diff.js`.
- [ ] `CLAUDE.md` layout lists `src/engine/` and `schema/`; README status line mentions `validate`.
- [ ] Full chain green; commit `build: ship the zone schema in the package`.
