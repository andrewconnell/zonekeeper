# Import, promote, init and --from-cf-dns

- Issue: [#8](https://github.com/andrewconnell/zonekeeper/issues/8)
- Founding design: [CLI](issue-1333-20261212-zonekeeper-design.md#cli) and [Import: everything starts protected](issue-1333-20261212-zonekeeper-design.md#import-everything-starts-protected)

## Intent

A stranger arrives with a zone that already works. The first run has to read it, change nothing, and leave nothing writable until they hand records over one decision at a time. The launch line is literal: Zonekeeper cannot change a record you have not handed it. Existing users of the original tool, `infra/cf-dns` in andrewconnell.com, need a lossless way in: `--from-cf-dns` is step one of that migration.

## Goals

- `zonekeeper import <zone> [--credential <name>]` writes a zone file from the live zone in which every record is protected and the first `plan` shows no changes.
- `zonekeeper import <zone> --from-cf-dns <path>` converts a cf-dns `zone.yaml` without losing any managed or protected choice.
- `zonekeeper promote <zone> [--name <n>] [--type <t>]` hands records to Zonekeeper by flipping them to `managed: true`, editing the file in place.
- `zonekeeper init <zone> [--credential <name>]` runs `import` and prints the token and secret setup.

## Non-goals

- **The workflow file.** Writing `.github/workflows/zonekeeper.yml`, `init --workflow`, and adding a credential's env lines to the workflow move to #9, where the Action's inputs and jobs are designed and the template is checked by zizmor and actionlint. `init` here does not write any workflow.
- Merging an import into an existing zone file (locked out of v1).
- New record types or SVCB/HTTPS keys in the schema.
- `snapshot`, the exit codes and the "validate first" rule: already shipped in #3. They stay as they are.

## Anti-goals

- `import` or `init` changing the live zone. Both only ever read.
- An imported record that is writable before the user promotes it.
- `promote` losing the user's hand-written comments or layout.
- Real zone data, zone IDs or tokens in fixtures: fixtures use `example.com` data and the placeholder ID `0123456789abcdef0123456789abcdef`.

## Constraints

- One Cloudflare module: `src/engine/cloudflare.ts` stays the only code that calls the API. `import` uses `resolveZoneId` and `CloudflareDns.listRecords`.
- Read token only (`ZONEKEEPER_<CREDENTIAL>_READ`) for `import` and `init`; `--from-cf-dns` and `promote` need no token.
- 100% coverage, TypeScript only, erasable syntax.
- Every written file must load and pass the same `loadZoneFile` and validation the other commands use.

## Approaches

1. **Write YAML through the `yaml` library's document API. Chosen.** `yaml` is already a dependency for parsing. `import` and `--from-cf-dns` build a `Document` with controlled scalar styles and a blank line between records; `promote` parses the file into a `Document`, edits the matched record nodes, and writes it back, so comments and hand layout survive.
1. **Hand-written string template.** Rejected: escaping TXT and DKIM values (quotes, backslashes, long strings) is easy to get wrong, and `promote` would still need a parser.
1. **`promote` regenerates the whole file from parsed data.** Rejected: it drops every comment the user wrote, which works against reviewing records one decision at a time.

## Design

### Import (`import <zone>`)

- Credential: `--credential <name>`, default `default` (tokens `ZONEKEEPER_DEFAULT_READ` / `_EDIT`). The name must match the schema's credential pattern; a bad name fails before any network call.
- Output path: `<zones dir>/<zone>.yaml`, where the zones dir is `--zones <dir>` or `zones`, created if missing. If the file exists, exit 1 before any network call and write nothing.
- Reads the zone by name (`resolveZoneId` with no pin) and lists its records. Writes `zone`, `zoneId` (always pinned), `credential`, `checks.mail` (`present` when the zone has any MX that is not a null MX, `0 .`; otherwise omitted), and `records`.
- Cloudflare-owned records (`isCloudflareOwned` in `diff.ts`) are skipped.
- **Records the zone file cannot describe are skipped and listed.** Import covers only what Zonekeeper supports today: a record whose type is outside `RecordType` (PTR, TLSA, SSHFP, URI and so on), or an SVCB/HTTPS record whose `value` carries a key the schema rejects (such as `dohpath`), is left out of the file. The output names each one (`skipped 2 records Zonekeeper can't describe yet: TLSA _25._tcp.mail, PTR 1.2`) and says they stay untouched in Cloudflare and show as undeclared in every plan. Such a zone therefore has no clean first plan, and `plan --exit-code` exits 2 for it; that is the accepted cost. Widening the schema is out of scope. (Decided with the user, 2026-12-14.)
- Each record is written with every field the live record has a value for:
  - `name`: `@` for the apex, otherwise relative to the zone (`shortName`).
  - `type`.
  - `content` for simple types; `data` for the types Cloudflare models with `data` (SRV, CAA, DS, SVCB, HTTPS), with SVCB and HTTPS `value` converted to `params` by `parseSvcParams`.
  - `priority` for MX.
  - `proxied` on A, AAAA and CNAME only (the schema rejects it elsewhere).
  - `ttl`, always.
  - `comment` only when the live comment is non-empty; `tags` only when non-empty.
  - `managed: false` and a `protected` reason (below).
- Record order: by name (apex first), then type, then content, so a re-import of the same zone produces the same file.
- **The first plan is clean** for every zone whose records are all describable. For every fixture, `buildPlan(imported, live)` has no drift. The exact field mapping (TXT quoting, which types use `data`) is whatever makes this hold; the round-trip test is the authority.
- **A live zone that breaks the rules.** If the written file fails validation (two SPF records at one name, DMARC without `p=`, a zone with no records), `import` still writes it, prints the diagnostics in the usual format, and exits 1. The file is the zone as it is; the user fixes the record in Cloudflare or removes it from the file.
- Success prints the path, the record count, and the next step: review the reasons, then `zonekeeper promote <zone>`.

### Recognition list (`src/engine/recognize.ts`)

One module, one exported function from a live record to its `protected` reason, with tests. First match wins:

| Record | Reason |
| --- | --- |
| MX | `delivers mail for the domain` |
| TXT whose content starts with `v=spf1` | `SPF: authorizes mail senders` |
| TXT at `_dmarc` | `DMARC: mail authentication policy` |
| TXT or CNAME at `*._domainkey` | `DKIM key, usually rotated by the mail provider` |
| any record at `_domainconnect` | `Domain Connect: used by the DNS provider` |
| TXT starting with a known verification prefix | `<service> domain verification` |
| anything else | `imported, not yet reviewed` (exported as a constant) |

Verification prefixes, as the starting list: `google-site-verification=`, `MS=`, `ms-domain-verification=`, `facebook-domain-verification=`, `apple-domain-verification=`, `atlassian-domain-verification=`, `docusign=`, `stripe-verification=`, `zoom-domain-verification=`, plus TXT records at `_github-challenge-*` names. Each entry carries its service name for the reason.

### Convert (`import <zone> --from-cf-dns <path>`)

- Offline: no token, no network. Reads the cf-dns file with the `yaml` library and checks its shape enough to report a clear error on a non-cf-dns file.
- The `<zone>` argument must equal the file's `zone:`.
- Keeps `zone`, `zoneId`, and for every record `name`, `type`, `content`, `data`, `priority`, `proxied`, `ttl`, `comment`, `managed`, `protected` and `state`, exactly. Adds `credential` (`--credential`, default `default`) and `checks.mail: present` (cf-dns required exactly one MX).
- SVCB and HTTPS `data.value` strings become `data.params` via `parseSvcParams`; `priority` and `target` stay.
- A record with no `comment` in the source gets none (Zonekeeper reads an omitted comment as unmanaged).
- Record order is the source file's order. The source's header comments are not carried over.
- Same refusal if the output exists, and the same "write, report diagnostics, exit 1" rule if the result does not validate.
- Fixtures: an `example.com` file in cf-dns shape modelled on andrewconnell.com's (SVCB with the escaped `alpn` value, SRV, `state: absent`, `ttl: 3600`, protected records), never the real file.

### Promote (`promote <zone> [--name <n>] [--type <t>]`)

- Offline. Loads and validates the zone file first like every command; an invalid file changes nothing.
- No selectors: flips every `managed: false` record whose `protected` is exactly the generic import reason.
- `--name` and/or `--type`: flips every `managed: false` record matching all given selectors, whatever its reason. `--name` takes the zone-file form (`@`, `www`).
- A flip sets `managed: true` and removes the `protected` key, editing the parsed `Document` so everything else in the file is unchanged.
- Comments attached to the `protected` pair (above it, or after it on the same line) move to the `managed` pair instead of being lost: that is where a user writes why a record was protected. (Builder-check finding, settled as the design's call.)
- Prints each flipped record (`TXT @`, with content) and the count. Nothing to flip without selectors: exit 0 with a message. A selector that matches no protected record: exit 1.
- The edited file is validated before it is written; if it fails, nothing is written and exit 1.

### Init (`init <zone> [--credential <name>]`)

- Runs `import` with the same arguments and stops if it fails (output exists, missing token, API error). If the import wrote a file that fails validation, `init` still prints the setup, after the diagnostics, and exits 1.
- Then prints: the two tokens to create with their permissions (from the README's table: `Zone` → `DNS` → `Read`, and `Zone` → `DNS` → `Edit`, limited to the zone), the `gh secret set ZONEKEEPER_<NAME>_READ` and `_EDIT` lines, and a line saying the workflow comes with the GitHub Action.

### CLI wiring

- New commands in `COMMANDS` and `USAGE` in `src/cli/main.ts`: `import`, `promote`, `init`. `import` and `init` take `--credential`, `--zones`; `import` also takes `--from-cf-dns`; `promote` takes `--name`, `--type`, `--zones`. Each takes exactly one zone.
- `import` and `init` cannot use the existing "load and validate every zone first" path, because the file does not exist yet; they validate their arguments instead.

### Code layout

- `src/engine/recognize.ts`: the recognition list.
- `src/engine/import.ts`: live records to a `ZoneFile` (pure), and cf-dns data to a `ZoneFile` (pure).
- `src/engine/write-zone.ts`: `ZoneFile` to YAML text (header with the schema comment, quoting, blank lines between records).
- `src/engine/promote.ts`: select and flip records in a parsed `Document` (pure on text in, text out).
- CLI wiring in `src/cli/main.ts`.

## Left to the builder

- Exact output wording, within the shapes above.
- Scalar styles in the written YAML, as long as values round-trip exactly and the file reads cleanly.
- Whether `writeZone` and `promote` share a helper.
