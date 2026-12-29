# zonekeeper

[![@andrewconnell/zonekeeper on npm](https://img.shields.io/npm/v/@andrewconnell/zonekeeper?logo=npm&label=zonekeeper&color=0E1F43)](https://www.npmjs.com/package/@andrewconnell/zonekeeper)

Cautious DNS-as-code for Cloudflare: a GitHub Action and CLI that cannot change a record you have not handed it.

Keep each zone as a YAML file in your repository. A pull request shows the exact plan as a comment, and the merge applies only that reviewed plan. Zonekeeper starts with every record protected, never deletes a record you did not mark for deletion, and runs only in your own GitHub Actions and on your machine. It is for people who run DNS on Cloudflare and do not want a tool to touch the records that carry their mail until they say so.

The product site is at [zonekeeper.andrewconnell.com](https://zonekeeper.andrewconnell.com/). To have an agent set Zonekeeper up for you, point it at the site's [agent runbook (llms.txt)](https://zonekeeper.andrewconnell.com/llms.txt).

![A Zonekeeper plan comment on a pull request: three managed changes for example.com (an update, a create and a delete), one undeclared record that will not be touched, and the plan's fingerprint](docs/images/plan-comment.png)

## Quick start

You need a GitHub repository where you are an admin, a Cloudflare zone, the [GitHub CLI](https://cli.github.com/) and Node.js 22.18 or later. Replace `example.com` with your zone in every step. Nothing in these steps can change the zone.

> [!IMPORTANT]
> Zonekeeper applies only from `main`. If your default branch has another name, change `main` in the commands below and in the generated workflow.

1. In the Cloudflare dashboard, go to **My Profile** → **API Tokens** → **Create Token** → **Create Custom Token**, and create two tokens. Under **Zone Resources**, choose **Include** → **Specific zone** → your zone. The edit token is first used when you merge a managed change, and storing it now keeps it out of your shell.

    | Token | Permission | Secret name |
    | --- | --- | --- |
    | Read | `Zone` → `DNS` → `Read` | `ZONEKEEPER_DEFAULT_READ` |
    | Edit | `Zone` → `DNS` → `Edit` | `ZONEKEEPER_DEFAULT_EDIT` |

1. In the root of your repository, paste the read token at the prompt, then run `init`:

    ```bash
    printf 'Cloudflare read token: '; read -rs ZONEKEEPER_DEFAULT_READ; echo; export ZONEKEEPER_DEFAULT_READ
    npx @andrewconnell/zonekeeper init example.com
    ```

    `init` writes `zones/example.com.yaml` with every live record protected and `credential: default`, writes the workflow to `.github/workflows/zonekeeper.yml`, and prints the commands of the next step. The zone file holds only what DNS already publishes, plus the zone ID, so it is safe in a public repository.

1. Store the tokens as GitHub secrets. The edit token goes in a `zonekeeper-apply` environment that only `main` can use. Type `{owner}/{repo}` as shown: `gh` fills it in from your Git remote. Each `gh secret set` prompts for a value: paste the edit token first, then the read token.

    ```bash
    gh api -X PUT 'repos/{owner}/{repo}/environments/zonekeeper-apply' -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
    gh api -X POST 'repos/{owner}/{repo}/environments/zonekeeper-apply/deployment-branch-policies' -f name=main
    gh secret set ZONEKEEPER_DEFAULT_EDIT --env zonekeeper-apply
    gh secret set ZONEKEEPER_DEFAULT_READ
    ```

1. Commit both files on a branch and open a pull request:

    ```bash
    git switch -c zonekeeper
    git add zones .github/workflows/zonekeeper.yml
    git commit -m "Track example.com DNS with Zonekeeper"
    git push -u origin zonekeeper
    gh pr create --fill
    ```

1. Wait for the **zonekeeper / Plan** check. Its comment on the pull request reads **No managed changes**, because every record is protected. Merge the pull request. The **Apply** job runs on `main` and writes nothing, because no record is managed yet.

    No check, or no comment? Make sure GitHub Actions is enabled, `ZONEKEEPER_DEFAULT_READ` is a repository secret, and the pull request changes `zones/` or the workflow. The job summary says why a plan was skipped.

1. Hand records over a few at a time:

    ```bash
    npx @andrewconnell/zonekeeper promote example.com --name www --type CNAME
    ```

    Omit `--name` and `--type` to promote every record whose `protected:` reason is still `imported, not yet reviewed`. Records Zonekeeper recognizes (MX, SPF, DMARC, DKIM, MTA-STS, TLS-RPT, domain verification, Domain Connect) keep a reason that says why they matter, and stay protected. A pull request that only promotes records plans as **No managed changes**, because the file still matches the zone. After that, change a managed record in a pull request, read the plan comment, and merge to apply it.

Records the zone file cannot describe (such as PTR or TLSA) are left out of the zone file and listed by `init`. They stay untouched in Cloudflare and show as undeclared in every plan. To install the command instead of running it through `npx`: `npm install --global @andrewconnell/zonekeeper`.

## How it stays cautious

Every record in a zone is in exactly one state, and only one state is ever written:

| State | Source | Written? |
| --- | --- | --- |
| Managed | declared `managed: true` | Yes: create, update, or delete (`state: absent` only) |
| Protected | declared `managed: false`, with a non-empty `protected:` reason | Never. Differences are reported. |
| Undeclared | live record with no declaration | Never. Reported, never deleted. |
| Cloudflare-owned | live record the API marks read-only | Never. Listed once as information, never counted as drift. |

Nothing is deleted by omission: removing a line from a zone file deletes nothing, and a record the zone file never mentions is reported, not removed. A tool that treats its config as the whole zone deletes what the config leaves out. In a zone that carries mail, that turns a typo, a bad merge or a record another service added (a DKIM key, a domain verification) into lost mail or a broken integration. Zonekeeper deletes a record only when its declaration says `state: absent`, so every deletion is a line a reviewer reads in the pull request. See [Delete a record](docs/recipes.md#delete-a-record).

A pull request shows the exact plan, and the merge applies only that reviewed plan: the apply checks the plan's fingerprint against the plan comment and writes nothing when they differ. See the [security model](docs/security-model.md).

A declaration that targets a Cloudflare-owned record (a Workers custom domain, for example) is skipped with a warning, because Cloudflare would refuse the write.

Each plan also shows the zone's DNSSEC status, read-only. When a zone publishes DNS-AID `_agents` SVCB records and DNSSEC is not active, the plan warns: scanners treat those records as unvalidated without it. Zonekeeper never changes DNSSEC or any other zone setting; enabling it stays a manual step in Cloudflare.

## Zone files

One file per zone, named after the zone, in a `zones/` folder (or any folder you pass with `--zones`):

```yaml
# zones/example.com.yaml
zone: example.com                          # must match the file name
zoneId: 0123456789abcdef0123456789abcdef   # optional pin
credential: default                        # ZONEKEEPER_DEFAULT_READ / _EDIT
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
- **MTA-STS:** a `_mta-sts` TXT record (or a CNAME to a provider that hosts the policy) and an `mta-sts` host (A, AAAA or CNAME, a wildcard at the same level, or an NS delegation) go together. `validate` and every plan warn, without failing, when one is declared without the other, when the TXT value is not `v=STSv1; id=<1 to 32 letters or digits>`, or when more than one TXT at the name starts with `v=STSv1`, which makes mail servers ignore them all. The policy file at `https://mta-sts.<domain>/.well-known/mta-sts.txt` is out of scope: Zonekeeper reads only DNS. Change the `id=` with every policy change, or mail servers keep the cached policy.
- **Fields Zonekeeper writes:** an update is a `PATCH` that sends only the record's name and type plus its declared fields, so a field the zone file does not declare is left as it is. `comment` and `tags` are managed only when declared: omit them and Zonekeeper neither compares nor sends them, so a comment or tag set in the dashboard survives; `comment: ""` or `tags: []` manages them as empty. `ttl` (default `1`, auto) and `proxied` (default `false`, valid only on A, AAAA and CNAME) always apply their defaults, because they change how the record is served.
- **`zoneId`:** with it, Zonekeeper reads the zone by ID and stops if Cloudflare calls it something else (a wrong ID, or a token reaching the wrong account). Without it, the zone is looked up by name.
- **Schema:** [`schema/zone.schema.json`](schema/zone.schema.json).

## The GitHub Action

`init` writes `.github/workflows/zonekeeper.yml` with three jobs. Each job declares its own permissions and holds only the token it needs. The file is yours to edit after that.

| Job | Runs on | Token | Does |
| --- | --- | --- | --- |
| `plan` | `pull_request` that changes the zones folder or the workflow | read | Validates and plans every zone. Posts one comment on the pull request, and updates it on each push. The comment ends with the plan's fingerprint. |
| `apply` | `push` to `main` that changes the zones folder or the workflow | edit | Applies the reviewed plan. See [When an apply stops](#when-an-apply-stops). |
| `drift` | daily `schedule`, and `workflow_dispatch` | read | Plans read-only. Keeps one open issue, `Zonekeeper: drift in <zone>`, for each zone that differs from its file, and closes it when the zone is clean. |

The Action's inputs:

| Input | Default | Meaning |
| --- | --- | --- |
| `command` | (required) | `validate`, `plan`, `apply` or `drift`. The Action never guesses it from the event. |
| `zones` | `zones` | The folder of zone files. |
| `github-token` | `${{ github.token }}` | Keep the default. Apply trusts only a plan comment that `github-actions[bot]` wrote and that nobody else edited. |
| `allow-unreviewed` | `false` | `apply` on `workflow_dispatch` only: apply a plan that no pull request reviewed. |

A pull request from a fork or from Dependabot gets no secrets, so the `plan` job validates the zone files, writes the job summary and skips the plan. Zonekeeper never uses `pull_request_target`.

### When an apply stops

The `apply` job writes only the plan the merged pull request's comment showed, and stops before any write when the current plan has a different fingerprint. The job summary then shows the current plan:

- A record changed in the Cloudflare dashboard: undo that change and re-run the job. The plan then matches the review.
- Any other cause, such as another pull request that merged first: check the plan in the summary, then run the workflow by hand on `main` with `allow-unreviewed` set. The run log shows a warning for this break-glass path.

The [security model](docs/security-model.md) lists every check the apply makes, where the edit token lives, and why forks get no plan.

## Credentials and tokens

A zone file names a credential, and a credential names a pair of Cloudflare API tokens in the environment: `ZONEKEEPER_<NAME>_READ` and `ZONEKEEPER_<NAME>_EDIT`, with the name upper-cased and `-` turned into `_` (`side-project` reads `ZONEKEEPER_SIDE_PROJECT_READ`). One token can cover zones in several accounts, so several zone files can share a credential.

Create both as custom tokens limited to the zones they serve:

| Token | Permission | Used by |
| --- | --- | --- |
| `ZONEKEEPER_<NAME>_READ` | `Zone` → `DNS` → `Read` | `plan`, `snapshot`, `import`, `init`, and the `plan` and `drift` jobs |
| `ZONEKEEPER_<NAME>_EDIT` | `Zone` → `DNS` → `Edit` | `apply` (reads and writes), and the `apply` job |

`Zone` → `DNS` → `Read` is all the read token needs: it covers looking a zone up by name (`GET /zones?name=`), reading it by a pinned `zoneId`, and listing its records. It also covers reading the zone's DNSSEC status (`GET /zones/{id}/dnssec`). No `Zone` → `Zone` permission is required. Confirmed on 2026-12-13 against live zones with a DNS-only token, which Cloudflare refused for a zone settings read.

## Commands

| Command | Network | Does |
| --- | --- | --- |
| `zonekeeper validate [zone...]` | none | Schema and zone rules for every zone file, or the named ones. |
| `zonekeeper plan [zone...] [--json] [--exit-code] [--expect-no-changes]` | read | Diffs each live zone against its file. `--exit-code` exits 2 when anything differs. `--expect-no-changes` exits 1 when any zone has a managed change. |
| `zonekeeper apply [zone...] [--expected-fingerprint <f>]` | edit | Plans every zone, then applies the managed changes one zone at a time. Re-plans each zone and fails if a managed change did not take. Stops at the first failing zone. With `--expected-fingerprint`, writes nothing unless the plan has that fingerprint. |
| `zonekeeper snapshot <zone> [--out <path>]` | read | The live records as JSON. |
| `zonekeeper import <zone> [--credential <name>]` | read | Writes `<zones>/<zone>.yaml` from the live zone with every record protected. Never overwrites. |
| `zonekeeper import <zone> --from-cf-dns <path>` | none | Converts a cf-dns `zone.yaml`, keeping every managed and protected choice. |
| `zonekeeper promote <zone> [--name <n>] [--type <t>]` | none | Hands protected records to Zonekeeper by setting `managed: true`, keeping the file's comments. |
| `zonekeeper init <zone> [--credential <name>] [--workflow] [--action-ref <sha>]` | read | Runs `import`, writes `.github/workflows/zonekeeper.yml`, then prints the tokens and secrets to create. The workflow pins the Action to the commit of this version's release tag, or to `--action-ref`. An existing workflow is kept: `init` adds only the env lines for a new credential. `--workflow` writes the workflow again, and skips the import when the zone file exists. |

Every command takes `--zones <dir>` (default `zones`). Every command except `import` and `init`, which write a new file, validates every zone it touches and reads every token it needs before the first network call, and does nothing if any of that fails. Exit codes: 0 clean, 1 error, 2 drift (`plan --exit-code` only). In GitHub Actions, validation problems are also written as annotations on the zone file.

## Learn more

- [Recipes](docs/recipes.md): hand records over, delete a record, replace an apex TXT value, mail and DNS-AID records, a second zone or credential, and rollback from a snapshot.
- [Security model](docs/security-model.md): which job holds which token, the fingerprint check, and the snapshot artifact.
- [Zone file reference](docs/zone-file-reference.md): every key the zone file accepts, generated from the schema.
- [Comparison](docs/comparison.md) with DNSControl, OctoDNS and the Terraform Cloudflare provider.
- [Example zone file and workflow](examples/).
- [Architecture decision records](docs/adrs/README.md) and the [design history](docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md).
- [Contributing](CONTRIBUTING.md) and [security policy](SECURITY.md).

## License

[MIT](LICENSE)
