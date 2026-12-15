# Import, promote and init Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `zonekeeper import`, `import --from-cf-dns`, `promote` and `init`, so an existing zone comes in fully protected and is handed over one decision at a time.

**Architecture:** Pure engine modules do the work: `recognize.ts` (a live record to its protected reason), `import.ts` (live records or cf-dns data to a `ZoneFile`), `write-zone.ts` (a `ZoneFile` to YAML text through the `yaml` Document API) and `promote.ts` (text in, text out, editing a parsed `Document` so comments survive). `src/cli/main.ts` wires the three commands; only `import` and `init` touch the network, through the existing `resolveZoneId` and `CloudflareDns`.

**Tech Stack:** TypeScript (erasable syntax), `yaml` 2.x Document API, Vitest, the fake Cloudflare in `test/helpers/fake-cloudflare.ts`.

**Spec:** `docs/superpowers/specs/issue-008-20261214-import-promote-init-design.md`

## Global Constraints

- 100% coverage (statements, branches, functions, lines); `npm run test:coverage` is the gate.
- TypeScript only, erasable syntax; relative imports name the `.ts` file.
- `src/engine/cloudflare.ts` stays the only module that calls the API (`test/engine/boundary.test.ts`).
- `import` and `init` use only the READ token (`ZONEKEEPER_<CREDENTIAL>_READ`); `--from-cf-dns` and `promote` use no token and make no network call.
- Fixtures: `example.com`-style data, zone ID `0123456789abcdef0123456789abcdef` only. Never copy `~/repos/andrewconnell.com/infra/cf-dns/zone.yaml` or any value from it.
- Credential default `default`; the name must match `^[a-z][a-z0-9-]*$`.
- Generic reason, exported constant: `imported, not yet reviewed`.
- Written file header: `# yaml-language-server: $schema=https://raw.githubusercontent.com/andrewconnell/zonekeeper/v1/schema/zone.schema.json`.
- Every written file must pass `loadZoneFile` + `validateZone`, or the command reports the diagnostics and exits 1.
- Commits: Conventional Commits, `related #8` footer.

## Review Focus

1. **YAML-hostile values.** A name of `*` or `@`, a TXT holding `"`, `\`, `#`, `: ` or a leading `-`, a comment with a trailing space: the written file must load back to exactly the same values. Pinned by the `write-zone` round-trip test over a hostile fixture (Task 2).
1. **Multi-string and quoted TXT.** Cloudflare returns `"part one" "part two"` and `"v=spf1 …"`; the import must show no drift for both. Pinned in the Task 3 round-trip test.
1. **A zone with no describable records** (empty, or only PTR): the file is still written, fails `minItems`, prints diagnostics, exits 1. Pinned in Task 6.
1. **Promote on a hand-edited file** (comments above and beside records, flow-style records, a record without a trailing blank line): only the flipped lines change. Pinned in Task 5 by comparing the output to an expected file byte for byte.
1. **Selector spelling.** `--type txt` and `--name example.com` must match `TXT @`. Pinned in Task 5.

---

### Task 1: Recognition list

**Files:**
- Create: `src/engine/recognize.ts`
- Test: `test/engine/recognize.test.ts`

**Interfaces:**
- Produces: `export const GENERIC_REASON = 'imported, not yet reviewed'`; `export function protectedReason(record: LiveRecord, zone: string): string`.

- [ ] **Step 1: Write the failing tests** — a table-driven `it.each` over `protectedReason(live, 'example.com')`, one row per spec row, plus first-match-wins and miss cases:

```ts
['MX', '@', 'mail.example.net', 'delivers mail for the domain'],
['TXT', '@', '"v=spf1 include:_spf.example.net -all"', 'SPF: authorizes mail senders'],
['TXT', '_dmarc', 'v=DMARC1; p=none', 'DMARC: mail authentication policy'],
['TXT', 's1._domainkey', 'v=DKIM1; k=rsa; p=abc', 'DKIM key, usually rotated by the mail provider'],
['CNAME', 's1._domainkey', 's1.dkim.example.net', 'DKIM key, usually rotated by the mail provider'],
['CNAME', '_domainconnect', 'connect.example.net', 'Domain Connect: used by the DNS provider'],
['TXT', '@', 'google-site-verification=abc', 'Google domain verification'],
['TXT', '@', 'MS=ms123', 'Microsoft domain verification'],
['TXT', '_github-challenge-example-org', 'abc123', 'GitHub domain verification'],
['TXT', '@', 'hello world', GENERIC_REASON],
['A', 's1._domainkey', '192.0.2.1', GENERIC_REASON],   // DKIM is TXT/CNAME only
['TXT', '_dmarc.sub', 'v=DMARC1; p=none', GENERIC_REASON], // only the zone's own _dmarc
```

Plus one row per remaining verification prefix (`ms-domain-verification=` → Microsoft, `facebook-domain-verification=` → Facebook, `apple-domain-verification=` → Apple, `atlassian-domain-verification=` → Atlassian, `docusign=` → DocuSign, `stripe-verification=` → Stripe, `zoom-domain-verification=` → Zoom). Live `name` is the FQDN (`s1._domainkey.example.com`); TXT content is matched after `unquote`.

- [ ] **Step 2: Run** `npx vitest run test/engine/recognize.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `src/engine/recognize.ts`: `shortName` for the name, `unquote` for content, an ordered list of `{ service, prefix }` for verification.
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): recognize protected record reasons` with `related #8`.

### Task 2: Parse zone text, and write a zone file

**Files:**
- Modify: `src/engine/zone-file.ts` (split out text parsing)
- Create: `src/engine/write-zone.ts`
- Test: `test/engine/zone-file.test.ts`, `test/engine/write-zone.test.ts`

**Interfaces:**
- Produces: `export function parseZoneText(raw: string, file: string): LoadResult` (what `loadZoneFile` now calls after reading); `export const SCHEMA_COMMENT: string` (the header line, without `# `); `export function writeZone(zone: ZoneFile): string`.

- [ ] **Step 1: Write the failing tests.**
  - `parseZoneText('zone: example.com\n', 'x.yaml')` returns `ok: true` with `data.zone === 'example.com'` and `zone.file === 'x.yaml'`; bad YAML returns `ok: false` with diagnostics carrying `file: 'x.yaml'`. Existing `loadZoneFile` tests stay green unchanged.
  - `writeZone` output starts with `# ${SCHEMA_COMMENT}\n`, has top-level keys in the order `zone`, `zoneId`, `credential`, `checks`, `records`, record keys in the order `name, type, content, data, priority, proxied, ttl, comment, tags, managed, protected, state`, and exactly one blank line between records (assert on `text.split('\n  - name:').length` and `/\n\n  - name:/` occurrences = records − 1).
  - **Round trip (Review Focus 1):** for a `ZoneFile` holding names `@`, `*`, `*.dev`, TXT contents `"quoted" "two"`, `back\\slash`, `a # not a comment`, `key: value`, `- dash`, an SVCB with `params: { alpn: ['h2','h3'], port: 443 }`, tags, and a comment with a trailing space: `parseZoneText(writeZone(zone), 'f').zone.data` deep-equals `zone`, and `validateZone` on it returns `[]`.
- [ ] **Step 2: Run** `npx vitest run test/engine/zone-file.test.ts test/engine/write-zone.test.ts` — Expected: FAIL, `parseZoneText` / module not found.
- [ ] **Step 3: Implement.** `loadZoneFile` reads then delegates to `parseZoneText`. `writeZone` builds `new Document(...)`, sets `commentBefore` to `SCHEMA_COMMENT`, sets `spaceBefore = true` on every record item after the first; plain scalars where safe, the library picks quoting (do not hand-quote). Omit undefined keys.
- [ ] **Step 4: Run** the tests — Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): write zone files as YAML` with `related #8`.

### Task 3: Live records to a zone file

**Files:**
- Create: `src/engine/import.ts`
- Test: `test/engine/import.test.ts`

**Interfaces:**
- Consumes: `protectedReason` (Task 1); `isCloudflareOwned` (`diff.ts`); `shortName`, `unquote` (`normalize.ts`); `parseSvcParams` (`svcb.ts`); `validateSchema` (`validate.ts`).
- Produces: `export interface ImportResult { zone: ZoneFile; skipped: string[] }` (each skipped entry is a label like `TLSA _25._tcp.mail`); `export function importLive(zone: string, zoneId: string, credential: string, live: readonly LiveRecord[]): ImportResult`.

- [ ] **Step 1: Write the failing tests.**
  - **Round trip (the spec's authority):** a fixture of live records covering A (proxied), AAAA, CNAME, MX, null MX (`.` priority 0), TXT quoted, TXT multi-string `"a" "b"`, TXT unquoted, SRV, CAA, DS, SVCB and HTTPS with `value: 'alpn="\"h2,h3\"" port="443"'`, NS, a record with comment and tags, a record with `comment: ''`, ttl 1 and ttl 3600. `buildPlan(importLive(...).zone, live)` satisfies `hasDrift(plan) === false`, and `validateSchema(result.zone)` is `[]`.
  - Every record has `managed: false` and the reason `protectedReason` gives; no record has `state`.
  - `zoneId` is pinned; `checks` is `{ mail: 'present' }` with a real MX, absent with only a null MX, absent with no MX.
  - `proxied` appears only on A/AAAA/CNAME; `comment` only when non-empty after trim; `tags` only when non-empty; `ttl` always; `priority` only on MX; data-typed records have `data` and no `content`; SVCB/HTTPS `data` has `params` and no `value`.
  - Ordering: input in reverse order produces apex first, then names ascending, then type, then content.
  - Skips: a `locked: true` record is dropped silently; a PTR and a `TLSA` are dropped and listed in `skipped` (`['PTR 1.2', 'TLSA _25._tcp.mail']`, sorted); an HTTPS whose value carries `dohpath=/q` is dropped and listed.
- [ ] **Step 2: Run** `npx vitest run test/engine/import.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `importLive`.** Type check against a `Set` of `RecordType` values. To decide "SVCB/HTTPS the schema rejects", convert the record and run `validateSchema` on a one-record `ZoneFile`; a problem whose path starts at that record means skip. TXT content: write `unquote(content)` when the result contains no `"`, otherwise the live content verbatim (the round-trip test decides; ledger a ruling if it forces something else). Data-typed records copy live `data` minus `value`.
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): import live records as protected` with `related #8`.

### Task 4: cf-dns to a zone file

**Files:**
- Modify: `src/engine/import.ts`
- Create: `test/fixtures/cf-dns/example.com.yaml` (cf-dns shape: header comment, `zone`, `zoneId: 0123456789abcdef0123456789abcdef`, records including a protected CNAME at `_domainconnect`, an SVCB at `_mcp._agents` with `data: { priority: 1, target: '.', value: 'alpn="\"h2,h3\"" port="443"' }`, an SRV, a managed record with `state: absent`, a record with `ttl: 3600`, a record with no comment), `test/fixtures/cf-dns/not-cf-dns.yaml` (`foo: bar`)
- Test: `test/engine/import.test.ts`

**Interfaces:**
- Produces: `export function fromCfDns(data: unknown, zone: string, credential: string): ZoneFile` — throws `Error` with a readable message on bad shape or zone mismatch.

- [ ] **Step 1: Write the failing tests.**
  - Parsing the fixture with `yaml.parse` and calling `fromCfDns(data, 'example.com', 'default')`: records equal the source records in source order with every listed field unchanged, except SVCB `data.value` replaced by `data.params` (`{ alpn: ['h2','h3'], port: 443 }`); `credential: 'default'`; `checks: { mail: 'present' }`; `zoneId` kept; the no-comment record has no `comment` key. `validateSchema` on the result is `[]`.
  - `fromCfDns(data, 'example.org', 'default')` throws `/zone example.com, not example.org/`.
  - `fromCfDns({ foo: 'bar' }, ...)`, `fromCfDns(null, ...)`, and a file whose `records` is not an array throw `/not a cf-dns zone file/`.
  - Unknown record keys in the source are dropped (cf-dns had none; this keeps the output schema-valid).
- [ ] **Step 2: Run** `npx vitest run test/engine/import.test.ts` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement `fromCfDns`.** Copy only the keys `name, type, content, data, priority, proxied, ttl, comment, managed, protected, state`.
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): convert cf-dns zone files` with `related #8`.

### Task 5: Promote

**Files:**
- Create: `src/engine/promote.ts`
- Create: `test/fixtures/promote/before.yaml`, `test/fixtures/promote/after.yaml` (hand-written: header comment, a comment above a record, a comment above `protected:`, an inline comment after a `protected:` value, one flow-style record `{ name: www, type: CNAME, ... }`, three generic-reason records and two with specific reasons)
- Test: `test/engine/promote.test.ts`

**Interfaces:**
- Consumes: `GENERIC_REASON` (Task 1); `fqdn` (`normalize.ts`).
- Produces: `export interface Selectors { name?: string; type?: string }`; `export interface PromoteResult { text: string; flipped: Array<{ label: string; value: string }> }` where `label` is `TYPE name` and `value` is the content or `JSON.stringify(data)`; `export function promoteText(text: string, zone: string, selectors: Selectors): PromoteResult`.

- [ ] **Step 1: Write the failing tests.**
  - No selectors on `before.yaml`: `text` equals `after.yaml` byte for byte (Review Focus 4): the three generic records read `managed: true`, have no `protected`, the comment that was above `protected:` now sits above `managed:`, the inline comment moved to the end of the `managed: true` line; everything else unchanged. `flipped` lists the three in file order.
  - `{ type: 'txt' }` flips every protected TXT whatever its reason; `{ name: '@' }` and `{ name: 'example.com' }` both match the apex; `{ name: 'www', type: 'CNAME' }` matches the flow-style record only (Review Focus 5).
  - Managed records are never touched; a selector matching nothing returns `flipped: []` and `text` unchanged.
- [ ] **Step 2: Run** `npx vitest run test/engine/promote.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** `parseDocument(text)`; walk `records` items; for a match set the `managed` scalar's value to `true` and delete the `protected` pair, moving its key's `commentBefore` onto the `managed` key's `commentBefore` (append after any existing) and its value's `comment` onto the `managed` value's `comment`. Return `doc.toString()`. The caller validates first, so the input is assumed valid.
- [ ] **Step 4: Run** the test — Expected: PASS. If the library cannot reproduce `after.yaml` exactly for the flow-style record, ledger a ruling and adjust the fixture only for that record.
- [ ] **Step 5: Commit** `feat(engine): promote protected records in place` with `related #8`.

### Task 6: `import` command

**Files:**
- Modify: `src/cli/main.ts`
- Test: `test/cli/main.test.ts`

**Interfaces:**
- Consumes: `importLive`, `fromCfDns`, `ImportResult` (Tasks 3–4); `writeZone` (Task 2); `parseZoneText`, `validateZone`; `resolveZoneId`, `CloudflareDns`; `readToken`.
- Produces (for Task 8): `async function importZone(args: Args, io: Io): Promise<{ code: 0 | 1; file?: string; credential: string }>` inside `main.ts`, where `file` is set whenever a file was written.

- [ ] **Step 1: Write the failing tests** (each in a fresh `mkdtempSync` cwd, fake Cloudflare zone `example.com` with ID `ID_NET`):
  - `import example.com` with `ZONEKEEPER_DEFAULT_READ` set: exit 0; `zones/example.com.yaml` exists (folder created); stdout names the path, the record count and `zonekeeper promote example.com`; a following `plan example.com --exit-code` against the same fake exits 0. The fake saw only GET calls.
  - `--credential personal` reads `ZONEKEEPER_PERSONAL_READ` and writes `credential: personal`; `--credential Bad_Name` exits 1 before any fetch call.
  - Missing token: exit 1, stderr names `ZONEKEEPER_DEFAULT_READ`, no file, no fetch call.
  - Output exists: exit 1, stderr says it exists, file unchanged, no fetch call.
  - Zero or two zone names: exit 1, `name exactly one zone`.
  - Unsupported live records: stdout says `skipped 1 record Zonekeeper can't describe yet: PTR 1.2` and that it stays untouched and shows as undeclared.
  - Live zone with two SPF TXT at the apex: file written, diagnostics on stderr, exit 1. Live zone with only a PTR (Review Focus 3): file written, `records` diagnostic, exit 1.
  - API error (unknown zone name): exit 1, `zonekeeper: example.com: Cloudflare has no zone …`, no file.
  - `--from-cf-dns test/fixtures/cf-dns/example.com.yaml` with no env at all: exit 0, file written, fetch never called. Zone mismatch and `not-cf-dns.yaml`: exit 1 with the engine's message, no file. Missing source path: exit 1, `cannot read`.
- [ ] **Step 2: Run** `npx vitest run test/cli/main.test.ts` — Expected: FAIL, `unknown command "import"`.
- [ ] **Step 3: Implement.** Add `import: { ...ZONES, credential: { type: 'string' }, 'from-cf-dns': { type: 'string' } }` to `COMMANDS`, and route `import` before `loadOrReport`. Order: names → credential pattern → output-exists → (token → fetch) or (read cf-dns) → `writeZone` → `mkdirSync(..., { recursive: true })` + `writeFileSync` → `parseZoneText` + `validateZone` and print diagnostics the way `loadOrReport` does (reuse: extract a `reportDiagnostics(diagnostics, io)` helper from `loadOrReport`).
- [ ] **Step 4: Run** `npm run test:coverage` — Expected: PASS at 100%.
- [ ] **Step 5: Commit** `feat(cli): import a zone as protected records` with `related #8`.

### Task 7: `promote` command

**Files:**
- Modify: `src/cli/main.ts`
- Test: `test/cli/main.test.ts`

**Interfaces:**
- Consumes: `promoteText` (Task 5); `loadZones`; `parseZoneText`, `validateZone`; `reportDiagnostics` (Task 6).

- [ ] **Step 1: Write the failing tests** (copy `test/fixtures/promote/before.yaml` into a temp `zones/example.com.yaml`):
  - No selectors: exit 0; file equals `after.yaml`; stdout lists `TXT @ …` lines and `promoted 3 records`. Run again: exit 0, `nothing to promote`, file unchanged.
  - `--type CNAME --name www`: exit 0, one record flipped.
  - `--name nope`: exit 1, `no protected record matches`, file unchanged.
  - Invalid zone file: exit 1 with diagnostics, file unchanged, no `promoteText` effect.
  - Zero zone names: exit 1, `name exactly one zone`.
  - Result fails validation: first look in `checkInvariants` for a rule a flip can break (one that treats managed and protected records differently). If one exists, build that fixture and assert exit 1, diagnostics, file unchanged. If none does, a valid file cannot become invalid by a flip: keep the check as a guard, mark it `/* v8 ignore next */` with a `reason:` comment, and ledger the ruling.
- [ ] **Step 2: Run** `npx vitest run test/cli/main.test.ts` — Expected: FAIL, `unknown command "promote"`.
- [ ] **Step 3: Implement.** `promote: { ...ZONES, name: { type: 'string' }, type: { type: 'string' } }`. Use `loadOrReport` (it validates first); read the file text; `promoteText`; validate the result with `parseZoneText` + `validateZone` before `writeFileSync`.
- [ ] **Step 4: Run** `npm run test:coverage` — Expected: PASS at 100%.
- [ ] **Step 5: Commit** `feat(cli): promote reviewed records to managed` with `related #8`.

### Task 8: `init`, usage and docs

**Files:**
- Modify: `src/cli/main.ts` (`init`, `USAGE`)
- Modify: `README.md` (a "Getting started" section: `init`, review the reasons, `promote`, plus `--from-cf-dns` for cf-dns users)
- Test: `test/cli/main.test.ts`

**Interfaces:**
- Consumes: `importZone` (Task 6); `credentialEnv`.

- [ ] **Step 1: Write the failing tests.**
  - `init example.com --credential personal` with the read token set: exit 0; the file is written; stdout, after the import lines, contains `ZONEKEEPER_PERSONAL_READ`, `Zone → DNS → Read`, `ZONEKEEPER_PERSONAL_EDIT`, `Zone → DNS → Edit`, `gh secret set ZONEKEEPER_PERSONAL_READ`, `gh secret set ZONEKEEPER_PERSONAL_EDIT`, and a line mentioning the GitHub Action workflow.
  - Output exists or token missing: exit 1, no setup printed.
  - Import wrote an invalid file (two SPF): diagnostics, then the setup, exit 1.
  - `init` does not accept `--from-cf-dns` (`parseArgs` strict error, exit 1).
  - `zonekeeper` with no arguments prints usage lines for `import`, `promote` and `init`.
- [ ] **Step 2: Run** `npx vitest run test/cli/main.test.ts` — Expected: FAIL, `unknown command "init"`.
- [ ] **Step 3: Implement** `init: { ...ZONES, credential: { type: 'string' } }`, calling `importZone` and printing the setup when `file` is set. Add the three commands and `--credential`, `--from-cf-dns`, `--name`, `--type` to `USAGE`. Write the README section (unwrapped prose, `1.` list numbering).
- [ ] **Step 4: Run** `npm run typecheck && npm run test:coverage && npm run test:scripts` — Expected: all PASS, coverage 100%.
- [ ] **Step 5: Commit** `feat(cli): init prints token and secret setup` with `related #8`, and `docs: getting started with import and promote` with `related #8` for the README.
