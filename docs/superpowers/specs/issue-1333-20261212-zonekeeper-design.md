# Zonekeeper: cautious DNS-as-code for Cloudflare

- Issue: [#1333](https://github.com/andrewconnell/andrewconnell.com/issues/1333) (spike: extract `infra/cf-dns` into Zonekeeper)
- Status: Approved
- Date: 2026-12-12
- Home: this document is the spike's write-up. It lives in the `andrewconnell/zonekeeper` repo as that repo's founding design.
- Related: [#1066](https://github.com/andrewconnell/andrewconnell.com/issues/1066) (Slingshot), [#505](https://github.com/andrewconnell/andrewconnell.com/issues/505) (the original DNS-as-code work that produced `infra/cf-dns`)

## Intent

`infra/cf-dns` reconciles one Cloudflare zone, `andrewconnell.com`, against a checked-in `zone.yaml`. Its design is cautious by construction: every record is managed, protected, or undeclared; protected and undeclared records are never written; deletion happens only through an explicit `state: absent`. Zonekeeper extracts that engine into its own public project so any repo can manage its own zones the same way.

Why, in Andrew's words and decisions:

1. Use it in his other repos, each of which owns its own zones (andrewconnell.com first, then Slingshot's shortlink zones, then others).
1. Publish it as a free project: a GitHub Action on the Marketplace plus an npm CLI, announced with an article on andrewconnell.com, a Show HN post, Product Hunt, and social posts.

The public launch shapes the design. The audience is people who already run DNS on Cloudflare, are wary of handing a tool write access to a zone that carries mail, and will judge the project in the first five minutes. Caution is the product: the pitch is "it cannot change anything you have not explicitly handed it, and it shows you exactly what it will do before it does it."

## Goals

- Manage any number of Cloudflare zones from the repo that owns them, across more than one Cloudflare account.
- Keep the cf-dns safety model exactly: managed, protected (with a required reason), undeclared (reported, never deleted); deletion only by explicit `state: absent`; drift reported, never auto-corrected outside managed records.
- On a pull request, post the exact plan as a comment. On merge, apply only that reviewed plan. On a schedule, report drift.
- Let a stranger go from nothing to a plan comment on a pull request by following the README, with no Zonekeeper-specific infrastructure.
- Import an existing zone so the first plan shows no changes and nothing can be written until the user opts records in.
- Handle SVCB and HTTPS records (DNS-AID `_agents` records) as structured data, not opaque strings.
- Replace `infra/cf-dns` in andrewconnell.com without a risky cutover, before the public launch.

## Non-goals (v1)

- DNS providers other than Cloudflare. Cloudflare-only is a positioning choice, not a gap to apologise for. The Cloudflare API calls stay behind one internal module so a second provider remains possible later, with no promise.
- Zone settings (DNSSEC enablement, SSL mode, and the like), redirects, page rules, Workers routes. DNSSEC status is reported, never changed.
- Shared ownership of a zone across repos. Each zone has exactly one owning repo. If another project needs a record in a zone (Slingshot's `links` records in `andrewconnell.com`), that record is added by a PR to the owning repo.
- A reusable workflow, a GitHub App, a hosted service, or any infrastructure run by Zonekeeper. A reusable workflow may come later as a convenience (see Approaches).
- Merging an import into an existing zone file.

## Anti-goals

The project fails, even if it technically works, if:

- it ever writes or deletes a record that is not declared `managed: true` in the zone file;
- an apply does anything other than what the reviewed plan on the merged pull request showed;
- the edit token is reachable from a pull request job;
- an import or `init` changes the live zone;
- a stranger has to read the source to get a first plan, or to understand which job holds which token;
- it needs any hosted component, account, or service beyond the user's own GitHub repo and Cloudflare tokens.

## Constraints

- **Cloudflare only.** The Cloudflare DNS records API, with zone lookup by name.
- **No hosted infrastructure.** Everything runs in the consumer's GitHub Actions or on the user's machine.
- **Repo.** `andrewconnell/zonekeeper`, public from day one, MIT licence, TypeScript with `strict: true`. No instance values, zone IDs, or secrets in the tree; test fixtures use `example.com`-style data.
- **Names.** npm package `zonekeeper` (unscoped; available as of 2026-12-12, claim it early) with bin `zonekeeper`. Other small GitHub repos use the name, so the Marketplace listing name may need a qualifier such as "Zonekeeper DNS for Cloudflare".
- **Conventions.** The repo follows andrewconnell.com's conventions, reusing the port Slingshot issue #1 is doing: `CLAUDE.md` and `.claude/rules/` (markdown, commits, superpowers, ADR, TypeScript, minus site-only rules), release-please with Conventional Commits, SHA-pinned actions plus `actions.lock`, zizmor and actionlint jobs, `permissions: contents: read` by default, `persist-credentials: false`, Dependabot grouped `ci:` updates, the same issue template and labels, signed commits and squash merges on `main`, issue-prefixed superpowers specs and plans (specs kept, plans deleted before merge), ADRs.
- **TypeScript build.** Zonekeeper is a published package and a JavaScript Action, so it compiles to `dist/` (the `.claude/rules/TYPESCRIPT.md` "ships an artifact" path), not Node type stripping.

## Approaches considered

### Where the code comes from

1. **Port `infra/cf-dns` with its tests, then generalise. Chosen.** The tests encode fixes already paid for: Cloudflare mirroring SRV/SVCB `data.priority` into a top-level field, HTML bodies on 5xx responses, payload matching inside ambiguous `(type, name)` groups, create-before-delete ordering, post-apply verification. Each new capability lands on a green suite.
1. **Rewrite from scratch.** A cleaner record model from day one, but those edge cases would be rediscovered on a production mail domain. Rejected.

### How the Action is packaged

1. **JavaScript Action (`runs.using: node24`) with a bundled `dist/`, in the same package as the CLI. Chosen.** One release tag covers the Action and the CLI, so they cannot drift. No npm install at run time. The format the Marketplace expects.
1. **Composite Action that runs `npx zonekeeper@x.y.z`.** Fetches from the npm registry on every run, and the Action and the CLI can drift apart. Rejected.
1. **Docker Action.** Slower to start, Linux only. Rejected.

### How a consumer repo calls it

1. **`zonekeeper init` writes a complete, explicit workflow into the consumer repo. Chosen.** Separate PR, apply and drift jobs, each with its own `permissions:` and only the secrets it needs, visible in the consumer's own file. A reviewer can see that only the apply job holds the edit token; consumers can wrap it with their own gates (andrewconnell.com's zizmor and actionlint checks). Dependabot bumps the pinned Action SHA. Cost: when a release changes the recommended workflow shape, consumers re-run `init --workflow` or edit by hand.
1. **A reusable workflow in Zonekeeper's repo that consumers call with their secrets.** About 15 lines per consumer and free upgrades, but the token split moves out of sight into Zonekeeper's repo, which is the harder sell to the cautious audience. Not in v1; may be added later as a convenience.

## Design

### Two repos, one owner per zone

```
andrewconnell/zonekeeper (public)          a consumer repo (andrewconnell.com, slingshot, a stranger's)
├── src/        engine, CLI, Action        ├── zones/
├── dist/       bundled Action entry       │   ├── example.com.yaml
├── action.yml                             │   └── example.net.yaml
├── schema/     zone file JSON Schema      └── .github/workflows/
├── examples/   sample zone + workflow         └── zonekeeper.yml   ← written by `zonekeeper init`
└── docs/
```

Zonekeeper's repo never holds anyone's zone file or token and never runs anything on anyone's behalf. Each consumer repo holds its zone files, its Cloudflare tokens as repo secrets, and the workflow that calls the Action.

### Zone files

One file per zone, in a folder (default `zones/`, overridable with `--zones <dir>` and the Action's `zones` input). File name is the zone name plus `.yaml`; validation fails if the `zone:` value and the file name disagree.

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/andrewconnell/zonekeeper/v1/schema/zone.schema.json
zone: example.com
zoneId: 0123456789abcdef0123456789abcdef   # optional pin, written by import
credential: personal                       # ZONEKEEPER_PERSONAL_READ / ZONEKEEPER_PERSONAL_EDIT
checks:
  mail: present                            # present | none; omitted = no MX check
records:
  - name: "@"
    type: MX
    content: example-com.mail.protection.outlook.com
    priority: 0
    managed: false
    protected: "delivers all mail for the domain"

  - name: _index._agents
    type: SVCB
    data:
      priority: 1
      target: www.example.com.
      params:
        alpn: [h2, h3]
        port: 443
    ttl: 3600
    comment: "DNS-AID entrypoint"
    managed: true
```

- **`credential`** names a token pair, not a Cloudflare account. Cloudflare tokens are scoped to zones, and one token can cover zones in several accounts, so the mapping is zone → credential. The Action and CLI read `ZONEKEEPER_<CREDENTIAL>_READ` and `ZONEKEEPER_<CREDENTIAL>_EDIT` from the environment, where `<CREDENTIAL>` is the name upper-cased with `-` turned into `_`. Credential names match `^[a-z][a-z0-9-]*$`.
- **`zoneId`** is optional. Without it, Zonekeeper resolves the zone by name (`GET /zones?name=`). With it, Zonekeeper reads `GET /zones/{zoneId}` and fails every command if the returned name differs from `zone:` (wrong ID, or the token reaches the wrong account). Cloudflare documents `DNS Read` as sufficient for `GET /zones/{zoneId}`, so a pinned zone needs no permission beyond the DNS ones. Whether the by-name list also works with `DNS Read` alone, or needs `Zone → Zone → Read`, is unconfirmed; the builder tests it with a DNS-only token, and the README's token instructions list `Zone → Zone → Read` only if it is needed. `import` always pins `zoneId`, so imported zones never depend on the by-name lookup after the first run.
- **`checks.mail`** replaces cf-dns's hard-coded "exactly one MX" rule, which would fail every zone without mail. `present` requires at least one MX. `none` allows no MX except a null MX (`0 .`, RFC 7505). Omitted means no MX check. The SPF and DMARC rules stay on for every zone, because they are universally correct: SPF content starts with `v=spf1`, at most one SPF record per name, DMARC content contains `p=`, at most one DMARC record per name.
- **Record keys** are cf-dns's (`name`, `type`, `content` or `data`, `priority`, `proxied`, `ttl`, `comment`, `managed`, `protected`, `state`) plus `tags` (Cloudflare record tags, `name:value` strings). Names are lowercase, `@` for the apex, otherwise relative to the zone; validation rejects uppercase names because matching is on the literal string and a case variant of a protected name would lose its protection.
- **Record types:** A, AAAA, CNAME, MX, TXT, SRV, SVCB, HTTPS, CAA, NS, DS.
- **Schema** is published at a stable URL per major version, so editors validate zone files with no extension beyond the YAML language server.

### Record states and plan buckets

The cf-dns model, kept exactly, plus one informational bucket:

| Bucket | Source | Written? |
|---|---|---|
| Managed | declared `managed: true` | Yes: create, update, or delete (`state: absent` only) |
| Protected | declared `managed: false`, with a non-empty `protected:` reason | Never. Differences are reported. |
| Undeclared | live record with no declaration | Never. Reported, never deleted. |
| Cloudflare-owned | live record the API marks read-only (Workers custom domains create these) | Never. Listed once as information, never counted as drift. |

`state: absent` is valid only on `managed: true` records (schema rule). `apply` reads only the managed bucket; that remains the enforcement point. The builder confirms which field the API uses to mark Cloudflare-owned records against a live zone that has a Workers custom domain (Slingshot's zones will).

### Updates preserve what is not declared

cf-dns updates with `PUT`, a full replace, so a record whose declaration has no `comment` loses its dashboard comment on the next update (documented as an operator gotcha in `docs/dns-runbook.md`). Zonekeeper updates with `PATCH` and sends only declared fields plus the record's identity:

- `comment` and `tags`: omitted means "not managed by Zonekeeper"; not compared, not sent. `comment: ""` or `tags: []` manages them as empty.
- `ttl` (default 1, auto) and `proxied` (default false, valid only on A, AAAA, CNAME): keep cf-dns's defaults, because they change how the record is served and an implicit "leave alone" would hide that. `import` writes both explicitly, so imported files have no implicit values.

### SVCB and HTTPS as structured data

cf-dns stores Cloudflare's `data.value` string verbatim. In `andrewconnell.com`'s zone file that string is `alpn="\"h2,h3\"" port="443"`, which no stranger could write by hand. Zonekeeper models RFC 9460 SvcParams:

- `params` keys: `mandatory` (list), `alpn` (list), `no-default-alpn` (true), `port` (integer), `ipv4hint` and `ipv6hint` (lists), `ech` (base64 string), and `keyNNNNN` (raw presentation string) for anything unregistered.
- Zonekeeper renders `params` to the value format Cloudflare's API accepts and parses Cloudflare's returned `data.value` back into `params` for comparison. Comparison is on the normalised structure (key order, list formatting and quoting do not matter; list order does, because ALPN order is meaningful).
- `priority: 0` (AliasMode) forbids `params`; validation enforces it.

**The live encoding is verified correct (2026-12-12).** Resolving `andrewconnell.com`'s `_index._agents` and `_mcp._agents` records over DNS-over-HTTPS (`cloudflare-dns.com/dns-query?...&type=SVCB`) returned `1 www.andrewconnell.com. alpn="h2,h3" port=443` with an RRSIG and the AD bit set. The published wire value has no literal quote characters in the ALPN; the escaping in today's `zone.yaml` is only how Cloudflare's API represents `data.value`. The parser must therefore read and write that API format. Build its fixtures from a real API snapshot of those records (with names replaced).

### Replacing a value in a multi-record group

Matching is on `(type, name)`, falling back to payload matching when a group has more than one record (apex TXT is the common case). Changing one value in such a group without marking the old one `state: absent` leaves both values live. cf-dns documents this as a two-entry procedure. Zonekeeper keeps the matching rule (guessing a pairing could overwrite a third party's verification record) and adds a plan warning: when a managed `create` and an undeclared live record share a group, the plan prints "did you mean to replace `<old value>`? Mark it `state: absent`." The warning appears in the PR comment, before merge.

### DNSSEC report

Each plan reads the zone's DNSSEC status (read-only) and shows it in the header. When a zone publishes `_agents` SVCB records and DNSSEC is not active, the plan warns, because DNS-AID scanners treat those records as unvalidated without it (see `docs/dns-agent-discovery-runbook.md`). Enabling DNSSEC stays a manual step. If reading DNSSEC status needs a permission beyond `Zone → DNS → Read`, the README's token instructions add it to the read token only; the builder confirms the exact permission.

### CLI

| Command | Network | Does |
|---|---|---|
| `zonekeeper validate` | none | Schema plus invariants for every zone file. |
| `zonekeeper plan [zone…] [--json] [--exit-code] [--expect-no-changes]` | read | Plans every zone (or the named ones). `--exit-code` exits 2 on any drift. `--expect-no-changes` exits non-zero when the managed bucket has any action. |
| `zonekeeper apply [zone…] [--expected-fingerprint <f>]` | read + edit | Snapshot, plan, fingerprint check, apply managed, re-plan and fail on leftovers. |
| `zonekeeper snapshot <zone> [--out <path>]` | read | Raw live records as JSON. |
| `zonekeeper import <zone> [--credential <name>]` | read | Writes `zones/<zone>.yaml` from the live zone. Refuses if the file exists. |
| `zonekeeper import <zone> --from-cf-dns <path>` | read | Converts a cf-dns `zone.yaml`, keeping its managed and protected choices; converts SVCB/HTTPS `value` strings to `params`. |
| `zonekeeper promote <zone> [--name <n> --type <t>]` | none | Flips records to `managed: true`. Without selectors it flips only records whose `protected` reason is the generic import reason; mail and third-party records with specific reasons flip only when named. |
| `zonekeeper init <zone> [--credential <name>] [--workflow]` | read | Runs `import`, writes the workflow if absent (or regenerates it with `--workflow`), adds the credential's secrets to the workflow's env, prints the token setup and `gh secret set` lines. |

Exit codes: 0 clean, 1 error, 2 drift (`plan --exit-code` only). Every command validates first and does nothing on an invalid file.

### Import: everything starts protected

`import` snapshots the live zone and writes every record (except Cloudflare-owned ones) with every field it saw, so the first plan shows no changes. Every record is `managed: false`:

- Records Zonekeeper recognises get a specific reason: MX ("delivers mail"), SPF TXT, `_dmarc`, `*._domainkey` (DKIM, usually rotated by the mail provider), `_domainconnect`, and well-known verification TXT records (`ms-domain-verification`, `google-site-verification`, and similar). The list lives in one module with tests.
- Everything else gets `protected: "imported, not yet reviewed"`.

Nothing can be written until the user runs `promote` (or edits flags by hand) and merges that change. The launch line is literal: Zonekeeper cannot change a record you have not handed it. `import` also writes `zoneId`, `credential`, and `checks.mail` (`present` if the zone has a non-null MX).

### The Action

One Action, `andrewconnell/zonekeeper`, with an explicit `command` input (`validate`, `plan`, `apply`, `drift`); it does not guess from the event. Other inputs: `zones` (folder), `github-token` (for comments and issues). Tokens arrive through the job's `env`.

| Trigger | Job | `command` | Secrets | Permissions | Behaviour |
|---|---|---|---|---|---|
| `pull_request`, same-repo branch | `plan` | `plan` | read | `contents: read`, `pull-requests: write` | Validate, plan every zone, post or update one comment (found by a hidden marker) with the plan fingerprint. The comment is posted even when nothing changes ("No managed changes"), so every reviewed PR leaves a fingerprint. |
| `pull_request`, fork or Dependabot | `plan` | `plan` | none available | `contents: read` | Detects the missing read token, runs `validate` only, and writes the job summary (these tokens cannot comment). Never uses `pull_request_target`. |
| `push` to `main`, path-filtered to the zones folder and the workflow file | `apply` | `apply` | read + edit | `contents: read`, `pull-requests: read` | See below. |
| `schedule`, `workflow_dispatch` | `drift` | `drift` | read | `contents: read`, `issues: write` | Read-only plan. Keeps one open issue per drifting zone (found by a title marker), updates it, closes it when the zone is clean. |

**Apply on `main`:**

1. Validate.
1. Snapshot every zone it will touch and upload the snapshots as an artifact before any write (the rollback record).
1. Plan. Compute the managed-bucket fingerprint.
1. If the managed plan is empty, stop successfully: there is nothing to write, so nothing needs a review. This is what lets a Dependabot bump of the pinned Action SHA, or any other PR that changes no zone, merge cleanly with no comment.
1. Otherwise find the pull request merged in this push (`GET /repos/{owner}/{repo}/commits/{sha}/pulls`) and read the fingerprint from its Zonekeeper comment. If they differ, fail before writing and print both plans. If there is no pull request or no comment (a direct push, a Dependabot PR merged while a managed record had drifted), fail unless the run is a `workflow_dispatch` with an explicit `allow-unreviewed: true` input (the break-glass path, visible in the run log).
1. Apply the managed bucket: create, then update, then delete.
1. Re-plan and fail if any managed action remains.

The fingerprint is a hash of the canonical managed actions (zone, action, key, changed fields, desired values, live record IDs). Protected and undeclared differences are not part of it, so a DKIM rotation in the dashboard does not block an unrelated apply. Any other change between review and merge does block it: a dashboard edit to a managed record, or another PR merged first. The recovery is a new PR, which posts a fresh plan.

Concurrency: apply runs one at a time per repo and never cancels in progress; plan jobs cancel superseded runs on the same PR.

### The generated workflow

`init` writes `.github/workflows/zonekeeper.yml` with the three jobs above (the `push` trigger path-filtered to the zones folder and the workflow file), the Action pinned by full commit SHA with its version as a trailing comment, `persist-credentials: false` on checkout, `permissions: contents: read` at the top, and each job's extra permissions and secrets declared on that job only. It must pass zizmor and actionlint as written (Zonekeeper's own CI runs both over the template). The consumer owns the file after that; adding a second zone needs no workflow change unless it uses a new credential, in which case `init` adds that credential's env lines.

### Release and distribution

- One release-please unit; tags `vX.Y.Z` (no component prefix), because `uses:` and the Marketplace expect that form. A floating `v1` tag is kept for Marketplace convenience; the docs and `init` always pin by SHA.
- `dist/` is committed and a CI check fails when it does not match a fresh build.
- npm publish with provenance through trusted publishing (OIDC), no long-lived npm token.
- Runtime dependencies kept minimal (a schema validator and a YAML parser that preserves source positions, so validation errors can point at file and line as GitHub annotations).

## Migration: andrewconnell.com off `infra/cf-dns`

No single step both writes to the zone and changes which tool writes.

1. **Convert.** `zonekeeper import andrewconnell.com --from-cf-dns infra/cf-dns/zone.yaml` writes the zone file, keeping every managed and protected choice. It lives at `infra/dns/andrewconnell.com.yaml` (Action input `zones: infra/dns`).
1. **Shadow.** Add Zonekeeper's `plan` (PR comment) and `drift` jobs with the read token only; drift reports to the job summary instead of opening issues while cf-dns's drift check still runs. cf-dns keeps validating and applying.
   - **DNS changes are frozen during shadow.** Two files describe one zone, and keeping them in lockstep by hand is exactly the kind of error the tool exists to prevent. Shadow is short, so a freeze costs little; an urgent change goes through cf-dns and is re-converted with `--from-cf-dns`.
   - **A temporary comparison job** runs on the drift schedule (and on dispatch): it runs `cf-dns plan --json` and `zonekeeper plan --json`, normalises both to `(zone, action, key, fields)` for the managed bucket, and fails on any difference. Known, intended differences are normalised away and listed in the job (for example, the converter omits `comment` where cf-dns had none, which is Zonekeeper's "unmanaged" meaning; the plans still agree because the live records carry no comment).
   - **Shadow ends** after two consecutive clean comparison runs and Andrew's sign-off on the cutover PR.
1. **Cutover PR.** Add Zonekeeper's `apply` job and remove `deploy-cf-dns.yml`'s apply in the same PR. The first apply runs with `--expect-no-changes`, so it fails instead of writing if the plan is not empty.
1. **Removal PR, a few weeks later.** Delete `infra/cf-dns`, `deploy-cf-dns.yml`, `dns-drift.yml`, `verify-cf-dns.yml`, and the `infra/cf-dns` release-please unit; update `CLAUDE.md`'s infra section, `docs/dns-runbook.md` (shrinks to andrewconnell.com specifics plus links to Zonekeeper's docs), `docs/dns-agent-discovery-runbook.md`, `infra/cloudflare-inventory.md`'s pointer, and `.github/settings-names.json`. Until this PR lands, rolling back is reverting the cutover PR.

Decisions in the migration (Claude's calls, for Andrew to check):

- **Reuse the existing secrets.** The workflow maps `ZONEKEEPER_ACCOM_READ: ${{ secrets.CLOUDFLARE_DNS_TOKEN_READ }}` (and `_EDIT`), so no token is created or rotated. `CLAUDE.md`'s rule that `CLOUDFLARE_API_TOKEN` never gains DNS permissions still holds.
- **No release gate on DNS.** The release gate (ADR 0042) holds deploys of unreleased *code*. After migration, andrewconnell.com has no DNS code, only zone data, and the Zonekeeper version is pinned by SHA. `infra/dns/` is therefore not a release unit and its apply is not gated; the reviewed-plan fingerprint replaces the gate as the safety check. ADR 0042 gets a note recording the exception.

The migration happens before the public launch: running his own mail domain on it is the proof, and the migration is material for the article.

## Launch

Order:

1. Step zero: create `andrewconnell/zonekeeper` (it does not exist as of 2026-12-12) and publish an early real pre-release to npm to hold the `zonekeeper` name.
1. Foundation: repo conventions, copied from Slingshot once Slingshot issue #1 (the same conventions port, still open as of 2026-12-12) has landed, rather than ported a second time from andrewconnell.com.
1. Engine port and the capabilities in this design, through pre-1.0 releases.
1. andrewconnell.com migrates (above) on a pre-1.0 release.
1. Slingshot's zones are imported (everything protected), including their `_agents` records and the Workers custom domain records (Cloudflare-owned bucket).
1. v1.0.0, Marketplace listing, npm `latest`.
1. Article on andrewconnell.com, Show HN, Product Hunt, social posts.

Success, as Andrew described it: Zonekeeper runs his own repos' zones, and a stranger can adopt it from the README alone. He did not set adoption numbers.

Docs the launch needs:

- **README quick start:** create the two tokens (exact permissions), `npx zonekeeper init example.com`, set the secrets, commit, open a PR, see the plan comment. A screenshot of a real plan comment near the top.
- **"The three states"** explained in one table, and why deletion is never by omission.
- **Security model:** which job holds which token, why forks get no plan, why `pull_request_target` is never used, the fingerprint check, the snapshot artifact.
- **Zone file reference** generated from the schema.
- **Recipes:** promoting records, deleting a record, replacing an apex TXT value, mail records, DNS-AID records, adding a second zone or credential, rollback from a snapshot.
- **Comparison** with DNSControl, OctoDNS and the Terraform Cloudflare provider, honest about what they do that Zonekeeper does not (many providers, mature ecosystems) and the one thing Zonekeeper does differently (nothing is writable until handed over, nothing is deleted by omission, apply equals the reviewed plan).
- `examples/` with a sample zone file and the generated workflow.

## Left to the builder

- Library choices (schema validator, YAML parser with positions, bundler), as long as runtime dependencies stay minimal.
- Plan comment layout, fingerprint canonicalisation, and the hidden markers' format.
- Cloudflare API retries and rate-limit handling.
- How `init` learns the SHA of its own release to pin.
- The exact import recognition list for verification TXT records.
- Splitting this design into issues in the new repo. A likely breakdown: foundation (conventions, from Slingshot #1); port engine and tests; multi-zone, credentials and zone lookup; `PATCH` updates with comments and tags; structured SVCB/HTTPS; Cloudflare-owned bucket and DNSSEC report; TXT replace warning; `import`, `promote`, `init`, `--from-cf-dns`; the Action with PR comment, fingerprint, apply and drift; packaging, npm provenance and Marketplace; docs and launch kit. The andrewconnell.com migration is an issue in this repo; Slingshot's adoption is an issue in Slingshot's repo.
