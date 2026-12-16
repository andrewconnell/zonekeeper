# zonekeeper

Cautious DNS-as-code for Cloudflare: a GitHub Action and CLI that cannot change a record you have not handed it.

> [!NOTE]
> Early pre-release. The engine is ported from the tool that runs a production mail domain's zone. The CLI validates, plans, applies and snapshots zones; the GitHub Action, `import` and `init` are still to come. Follow [#12](https://github.com/andrewconnell/zonekeeper/issues/12) for the road to v1.

## How it stays cautious

Every record in a zone is in exactly one state, and only one state is ever written:

| State | Source | Written? |
| --- | --- | --- |
| Managed | declared `managed: true` | Yes: create, update, or delete (`state: absent` only) |
| Protected | declared `managed: false`, with a non-empty `protected:` reason | Never. Differences are reported. |
| Undeclared | live record with no declaration | Never. Reported, never deleted. |
| Cloudflare-owned | live record the API marks read-only | Never. Listed once as information, never counted as drift. |

Nothing is deleted by omission: removing a line from a zone file deletes nothing. A pull request shows the exact plan, and the merge applies only that reviewed plan.

A declaration that targets a Cloudflare-owned record (a Workers custom domain, for example) is skipped with a warning, because Cloudflare would refuse the write.

Each plan also shows the zone's DNSSEC status, read-only. When a zone publishes DNS-AID `_agents` SVCB records and DNSSEC is not active, the plan warns: scanners treat those records as unvalidated without it. Zonekeeper never changes DNSSEC or any other zone setting; enabling it stays a manual step in Cloudflare.

## Getting started

Start from a zone that already works. Nothing Zonekeeper does at this stage can change it.

1. Create the read token (see [Credentials and tokens](#credentials-and-tokens)) and set it: `export ZONEKEEPER_DEFAULT_READ=...`.
1. Run `zonekeeper init example.com`. It writes `zones/example.com.yaml` with every record `managed: false` and a `protected` reason, and prints the tokens and secrets to create. The first `plan` shows no changes. Records the zone file cannot describe yet (such as PTR or TLSA) are left out and listed; they stay untouched in Cloudflare and show as undeclared in every plan.
1. Review the reasons. Records Zonekeeper recognizes (MX, SPF, DMARC, DKIM, domain verification, Domain Connect) say why they matter; the rest read `imported, not yet reviewed`.
1. Hand records over with `zonekeeper promote example.com`, which sets `managed: true` on every record still marked `imported, not yet reviewed`. Use `--name` and `--type` to hand over one record whatever its reason. Promote edits the file in place and keeps your comments.

Coming from cf-dns? `zonekeeper import example.com --from-cf-dns infra/cf-dns/zone.yaml` converts the file offline, keeping every managed and protected choice.

## Zone files

One file per zone, named after the zone, in a `zones/` folder (or any folder you pass with `--zones`):

```yaml
# zones/example.com.yaml
zone: example.com                          # must match the file name
zoneId: 0123456789abcdef0123456789abcdef   # optional pin
credential: personal                       # ZONEKEEPER_PERSONAL_READ / _EDIT
checks:
  mail: present                            # present | none; omit for no MX check
records:
  - name: "@"
    type: MX
    content: example-com.mail.protection.outlook.com
    priority: 0
    managed: false
    protected: "delivers all mail for the domain"

  - name: www
    type: CNAME
    content: example.com
    proxied: true
    tags: ["owner:web"]
    managed: true
```

- **Names** are lowercase, `@` for the apex, otherwise relative to the zone.
- **Types:** A, AAAA, CNAME, MX, TXT, SRV, SVCB, HTTPS, CAA, NS, DS.
- **SVCB and HTTPS** records declare `data.priority`, `data.target` and, in ServiceMode (priority 1 or more), RFC 9460 `data.params`: `mandatory`, `alpn`, `ipv4hint` and `ipv6hint` (lists), `no-default-alpn` (`true`), `port` (integer), `ech` (base64), and `keyNNNNN` (raw presentation string) for unregistered keys. Zonekeeper writes them in the format Cloudflare's API expects and compares them as structure: key order and quoting don't matter, list order does, because ALPN order is a preference. AliasMode (priority 0) takes no params. A DNS-AID entrypoint:

  ```yaml
  - name: _index._agents
    type: SVCB
    data:
      priority: 1
      target: www.example.com.
      params:
        alpn: [h2, h3]
        port: 443
    managed: true
  ```

- **`checks.mail`:** `present` needs at least one MX; `none` allows only a null MX (`0 .`, RFC 7505); omitted means no MX check. SPF and DMARC rules always apply: SPF starts with `v=spf1`, DMARC has a `p=` tag, and each name has at most one of each.
- **Fields Zonekeeper writes:** an update is a `PATCH` that sends only the record's name and type plus its declared fields, so a field the zone file does not declare is left as it is. `comment` and `tags` are managed only when declared: omit them and Zonekeeper neither compares nor sends them, so a comment or tag set in the dashboard survives; `comment: ""` or `tags: []` manages them as empty. `ttl` (default `1`, auto) and `proxied` (default `false`, valid only on A, AAAA and CNAME) always apply their defaults, because they change how the record is served.
- **`zoneId`:** with it, Zonekeeper reads the zone by ID and stops if Cloudflare calls it something else (a wrong ID, or a token reaching the wrong account). Without it, the zone is looked up by name.
- **Schema:** [`schema/zone.schema.json`](schema/zone.schema.json).

## Credentials and tokens

A zone file names a credential, and a credential names a pair of Cloudflare API tokens in the environment: `ZONEKEEPER_<NAME>_READ` and `ZONEKEEPER_<NAME>_EDIT`, with the name upper-cased and `-` turned into `_` (`side-project` reads `ZONEKEEPER_SIDE_PROJECT_READ`). One token can cover zones in several accounts, so several zone files can share a credential.

Create both as custom tokens limited to the zones they serve:

| Token | Permission | Used by |
| --- | --- | --- |
| `ZONEKEEPER_<NAME>_READ` | `Zone` → `DNS` → `Read` | `plan`, `snapshot`, `import`, `init` |
| `ZONEKEEPER_<NAME>_EDIT` | `Zone` → `DNS` → `Edit` | `apply` (reads and writes) |

`Zone` → `DNS` → `Read` is all the read token needs: it covers looking a zone up by name (`GET /zones?name=`), reading it by a pinned `zoneId`, and listing its records. It also covers reading the zone's DNSSEC status (`GET /zones/{id}/dnssec`). No `Zone` → `Zone` permission is required. Confirmed on 2026-12-13 against live zones with a DNS-only token, which Cloudflare refused for a zone settings read.

## Commands

| Command | Network | Does |
| --- | --- | --- |
| `zonekeeper validate [zone...]` | none | Schema and zone rules for every zone file, or the named ones. |
| `zonekeeper plan [zone...] [--json] [--exit-code]` | read | Diffs each live zone against its file. `--exit-code` exits 2 when anything differs. |
| `zonekeeper apply [zone...]` | edit | Applies managed changes only, one zone at a time, then re-plans and fails if any managed change did not take. Stops at the first failing zone. |
| `zonekeeper snapshot <zone> [--out <path>]` | read | The live records as JSON. |
| `zonekeeper import <zone> [--credential <name>]` | read | Writes `<zones>/<zone>.yaml` from the live zone with every record protected. Never overwrites. |
| `zonekeeper import <zone> --from-cf-dns <path>` | none | Converts a cf-dns `zone.yaml`, keeping every managed and protected choice. |
| `zonekeeper promote <zone> [--name <n>] [--type <t>]` | none | Hands protected records to Zonekeeper by setting `managed: true`, keeping the file's comments. |
| `zonekeeper init <zone> [--credential <name>]` | read | Runs `import`, then prints the tokens and secrets to create. |

Every command takes `--zones <dir>` (default `zones`). Every command except `import` and `init`, which write a new file, validates every zone it touches and reads every token it needs before the first network call, and does nothing if any of that fails. Exit codes: 0 clean, 1 error, 2 drift (`plan --exit-code` only). In GitHub Actions, validation problems are also written as annotations on the zone file.

## Learn more

- [Founding design](docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md)
- [Architecture decision records](docs/adrs/README.md)
- [Contributing](CONTRIBUTING.md) and [security policy](SECURITY.md)

## License

[MIT](LICENSE)
