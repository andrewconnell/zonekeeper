# Multiple zones, credentials and zone lookup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Manage every zone file in a folder, each naming a credential, resolve each zone by pinned ID or by name, replace the hard-coded MX rule with `checks.mail`, accept `tags` and DS, and give the CLI `plan`, `apply` and `snapshot`.

**Architecture:** Schema and invariants change in place. A new `src/engine/zones.ts` discovers, loads and validates the folder (including the file-name rule). `src/engine/credentials.ts` maps a credential to its environment variables. Zone lookup joins the client in `src/engine/cloudflare.ts`, the only module that calls Cloudflare. The CLI becomes async, parses with `node:util` `parseArgs`, and takes an injectable `fetch` so commands are tested end to end against a fake API.

**Tech Stack:** as #2.

**Spec:** `docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md` ("Zone files", "CLI"); issue #3.

## Global Constraints

- One file per zone, `<zone>.yaml`, in `zones/` by default or `--zones <dir>`; `zone:` must equal the file name.
- `credential` matches `^[a-z][a-z0-9-]*$`; tokens come from `ZONEKEEPER_<NAME>_READ` / `_EDIT`, name upper-cased, `-` → `_`. A missing variable names itself in the error.
- `zoneId` optional: with it, `GET /zones/{id}` and fail when the name differs; without it, `GET /zones?name=`.
- `checks.mail`: `present` needs at least one MX, `none` allows only a null MX (`0 .`), omitted means no check. SPF and DMARC rules stay on.
- Types A, AAAA, CNAME, MX, TXT, SRV, SVCB, HTTPS, CAA, NS, DS; `tags` are `name:value` strings.
- Exit codes: 0 clean, 1 error, 2 drift (`plan --exit-code` only). Every command validates every zone it touches first and does nothing on an invalid file.
- Read commands use the read token only; `apply` uses the edit token only.

## Review Focus

1. A zone named on the command line with no file must fail before any network call.
1. A pinned `zoneId` that resolves to another name must stop every command for that zone before it lists records.
1. A by-name lookup that finds zero or several zones must fail with what to do, never pick one.
1. `apply` across several zones stops at the first failure, so a bad token or a failed verification never rolls on to the next zone.
1. `tags` declared must be sent and compared; an omitted `tags` must not be compared (the `PATCH` semantics for omission arrive with #4).

---

### Task 1: schema and invariants

- [ ] Tests first: `credential` required with the pattern; `zoneId` optional; `checks.mail` enum; `tags` pattern; DS needs `data`; `checks.mail` present / none / null MX / omitted; second MX now allowed.
- [ ] Schema, types (`ZoneFile.credential`, `zoneId?`, `checks?`, `DeclaredRecord.tags?`, `LiveRecord.tags?`, `RecordType` adds DS), invariants.
- [ ] `tags`: `toApiBody` sends declared tags; `changedFields` compares sorted tags only when declared.
- [ ] Commit `feat(engine)!: zone files name a credential and their mail check`.

### Task 2: credentials and zone lookup

- [ ] `credentialEnv(name, mode)`, `readToken(env, name, mode)` in `src/engine/credentials.ts`.
- [ ] `resolveZoneId(zone, zoneId | undefined, token, fetchImpl?)` in `cloudflare.ts`: pinned → `GET /zones/{id}`, name check; unpinned → `GET /zones?name=`, exactly one or fail.
- [ ] Commit `feat(engine): resolve zones by pinned id or name`.

### Task 3: the zones folder

- [ ] `loadZones(dir, names): { zones: { loaded: LoadedZone; zone: ZoneFile }[]; diagnostics: Diagnostic[]; errors: string[] }` in `src/engine/zones.ts`: sorted `*.yaml`, named zones must exist, file-name rule located at `zone`.
- [ ] Commit `feat(engine): load every zone file in a folder`.

### Task 4: CLI

- [ ] `run(argv, io): Promise<number>`; `Io` gains `fetch`. `validate [zone…]`, `plan [zone…] [--json] [--exit-code]`, `apply [zone…]`, `snapshot <zone> [--out <path>]`, all with `--zones <dir>`.
- [ ] `renderMarkdown(plan, zone)` titles `# DNS plan: <zone>`; `--json` prints `{ "<zone>": plan }`.
- [ ] Commit `feat(cli)!: plan, apply and snapshot across a zones folder`.

### Task 5: docs

- [ ] README: zone file layout, credentials and the token permissions (by-name lookup permission marked unconfirmed until tested), commands.
- [ ] Commit `docs: describe zones, credentials and commands`.
