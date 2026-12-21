# Zonekeeper compared with DNSControl, OctoDNS and Terraform

Pick Zonekeeper when your DNS is on Cloudflare, the zone carries mail or other records you cannot afford to lose, and you want a pull request to show the exact change before anything is written. Pick another tool when you run DNS on more than one provider, need record types or Cloudflare features Zonekeeper does not cover, or want a mature project with a large community.

## At a glance

| | Zonekeeper | DNSControl | OctoDNS | Terraform Cloudflare provider |
| --- | --- | --- | --- | --- |
| Providers | Cloudflare only | 80 DNS providers, Cloudflare among them ([providers](https://docs.dnscontrol.org/provider/index)) | Many, through provider packages, Cloudflare in [`octodns-cloudflare`](https://github.com/octodns/octodns-cloudflare) ([docs](https://octodns.readthedocs.io/en/latest/)) | Cloudflare (other providers through their own Terraform providers) |
| Config format | One YAML file per zone | JavaScript, `dnsconfig.js` ([getting started](https://docs.dnscontrol.org/getting-started/getting-started)) | YAML | HCL, one `cloudflare_dns_record` resource per record ([resource](https://github.com/cloudflare/terraform-provider-cloudflare/blob/main/docs/resources/dns_record.md)) |
| Live record not in the config | Reported as undeclared, never written or deleted | Deleted on `push`, unless `NO_PURGE` or `IGNORE` covers it ([`NO_PURGE`](https://docs.dnscontrol.org/language-reference/domain-modifiers/no_purge)) | Deleted on `--doit`, unless a processor filters it out ([getting started](https://octodns.readthedocs.io/en/latest/getting-started.html)) | Not in state, so not touched |
| How deletion happens | Only an explicit `state: absent` on a managed record | Removing the record from `dnsconfig.js` | Removing the record from the YAML | Removing the resource from the configuration ([resource behavior](https://developer.hashicorp.com/terraform/language/resources/behavior)) |
| Review flow | Plan comment on the pull request, apply on `main` writes only if the plan matches the reviewed fingerprint | `preview`, then `push`, which plans again ([preview/push](https://docs.dnscontrol.org/commands/preview-push)) | Dry run by default, `--doit` applies, `--checksum` refuses an apply whose plan differs ([`sync.py`](https://github.com/octodns/octodns/blob/main/octodns/cmds/sync.py)) | `terraform plan -out`, then `terraform apply` of that saved plan ([apply](https://developer.hashicorp.com/terraform/cli/commands/apply)) |
| State file | None | None. Diffs against the live provider | None. Diffs against the live provider | Required ([state](https://developer.hashicorp.com/terraform/language/state)) |
| Where it runs | GitHub Action, or the CLI on your machine | CLI, anywhere | CLI, anywhere. A community [GitHub Action](https://github.com/marketplace/actions/octodns-sync) exists | Terraform CLI or HCP Terraform |
| Read vs edit credential | Built in: a read token for plan and drift, an edit token for apply only, in a `main`-only GitHub environment | Not built in. The Cloudflare token needs DNS edit ([provider](https://docs.dnscontrol.org/provider/cloudflareapi)) | Not built in. The Cloudflare token needs DNS edit ([provider](https://github.com/octodns/octodns-cloudflare)) | Not built in |

## DNSControl

What it does that Zonekeeper does not:

- Manages 80 DNS providers from one config, so a zone can move between providers or be served by two ([providers](https://docs.dnscontrol.org/provider/index)).
- Covers more record types, such as `TLSA` ([TLSA](https://docs.dnscontrol.org/language-reference/domain-modifiers/tlsa)).
- Manages Cloudflare features beyond DNS records: Page Rule redirects, Single Redirects and Worker routes ([Cloudflare provider](https://docs.dnscontrol.org/provider/cloudflareapi)).
- Exports a live zone as `dnsconfig.js`, BIND zone file or TSV with `get-zones` ([get-zones](https://docs.dnscontrol.org/commands/get-zones)).
- Has a larger community and a longer track record.

What Zonekeeper does differently:

- DNSControl purges by default. A record in the provider that is missing from `dnsconfig.js` is deleted on the next `push`. `NO_PURGE` turns that off for a domain, and the docs warn that deliberate deletes then become manual ([`NO_PURGE`](https://docs.dnscontrol.org/language-reference/domain-modifiers/no_purge)). `IGNORE` leaves matching records alone, and the docs call it a last resort ([`IGNORE`](https://docs.dnscontrol.org/language-reference/domain-modifiers/ignore)). Zonekeeper never deletes by omission and still deletes on purpose through `state: absent`.
- `push` computes its changes again at run time. Zonekeeper's apply stops before any write when the plan differs from the one a reviewer saw on the pull request.
- DNSControl has no protected state. Zonekeeper records why a record is off-limits (`managed: false` with a reason) and reports when it drifts.

## OctoDNS

What it does that Zonekeeper does not:

- Syncs the same zone to several providers, which suits split authority and provider migration ([docs](https://octodns.readthedocs.io/en/latest/)).
- The Cloudflare provider supports record types Zonekeeper does not describe, such as PTR, SSHFP, NAPTR and LOC ([`octodns-cloudflare`](https://github.com/octodns/octodns-cloudflare)).
- Caps large changes. A plan that updates or deletes more than 30% of a zone with at least 10 records fails unless you pass `--force`. A root NS change also needs `--force` ([`plan.py`](https://github.com/octodns/octodns/blob/main/octodns/provider/plan.py)). The thresholds are configurable per provider and per zone ([records](https://octodns.readthedocs.io/en/latest/records.html)).
- `--checksum` applies only when the plan matches the checksum of an earlier plan, the same idea as Zonekeeper's fingerprint ([`sync.py`](https://github.com/octodns/octodns/blob/main/octodns/cmds/sync.py), [changelog](https://github.com/octodns/octodns/blob/main/CHANGELOG.md)).
- Processors filter what it manages: `OwnershipProcessor` manages only the records in its sources and ignores all others, and allowlist and rejectlist filters select by name, value or type ([processors](https://octodns.readthedocs.io/en/latest/)).
- Has a larger community and a longer track record.

What Zonekeeper does differently:

- OctoDNS takes ownership of the zone by default. Its getting-started guide warns that it deletes any unexpected records ([getting started](https://octodns.readthedocs.io/en/latest/getting-started.html)). The thresholds limit how many records a mistake can delete, not whether one can. Zonekeeper writes no record it was not handed.
- Zonekeeper's safety needs no configuration. OctoDNS reaches a similar posture by adding processors and the checksum flow.
- Zonekeeper ships the pull request workflow: the plan comment, the apply that checks the reviewed fingerprint, and a daily drift issue. With OctoDNS you build that around `octodns-sync`.
- The `octodns-cloudflare` support list does not name SVCB or HTTPS. Zonekeeper manages both ([`octodns-cloudflare`](https://github.com/octodns/octodns-cloudflare)).

## Terraform Cloudflare provider

What it does that Zonekeeper does not:

- Covers far more of Cloudflare than DNS: the provider documents 292 resources, including rulesets, Workers, email routing and zone settings ([resources](https://github.com/cloudflare/terraform-provider-cloudflare/tree/main/docs/resources)).
- Fits into an existing Terraform codebase, with modules, variables and other cloud providers in the same plan.
- Applies exactly a saved plan: `terraform apply` of a plan file performs the operations in it without a new plan ([apply](https://developer.hashicorp.com/terraform/cli/commands/apply)).
- Brings existing records under management with `terraform import` ([resource](https://github.com/cloudflare/terraform-provider-cloudflare/blob/main/docs/resources/dns_record.md)) or [`cf-terraforming`](https://github.com/cloudflare/cf-terraforming), which generates the configuration and import commands.
- Maintained in Cloudflare's own GitHub organization ([repository](https://github.com/cloudflare/terraform-provider-cloudflare)).

What Zonekeeper does differently:

- Terraform needs a state file. HashiCorp advises against keeping it in version control and recommends a remote backend ([state](https://developer.hashicorp.com/terraform/language/state)). Zonekeeper keeps no state: the zone file and the live zone are the whole picture.
- Terraform deletes a record when its resource leaves the configuration ([resource behavior](https://developer.hashicorp.com/terraform/language/resources/behavior)). Zonekeeper deletes only on `state: absent`.
- A record created outside Terraform is not in state, so Terraform does not see it. Zonekeeper lists every undeclared record in every plan and in the drift issue.
- Zonekeeper has a protected state: a record documented in the zone file that is never written, with its differences reported.
- The resource is `cloudflare_dns_record` in provider v5 and `cloudflare_record` in v4 ([`cf-terraforming`](https://github.com/cloudflare/cf-terraforming)). Plan for that rename when you read older examples.

## What Zonekeeper does not do

- Providers other than Cloudflare ([ADR 0002](adrs/0002-cloudflare-only-no-hosted-infrastructure.md)).
- Record types outside A, AAAA, CNAME, MX, TXT, SRV, SVCB, HTTPS, CAA, NS and DS. Other live records, such as PTR or TLSA, show as undeclared and are left alone.
- Zone settings, DNSSEC, redirects, Workers or any other Cloudflare feature. It reads DNSSEC status and changes nothing.

## Choosing

- Pick **Zonekeeper** for Cloudflare zones where an accidental delete is the main risk, and where a pull request should show and gate the exact change.
- Pick **DNSControl** for many zones across many providers, with a full-ownership model and a JavaScript config.
- Pick **OctoDNS** for the same zone on several providers, or when you want change thresholds and filters you configure yourself.
- Pick the **Terraform Cloudflare provider** when you already run Terraform, or need to manage Cloudflare beyond DNS records.
- Combine them: Zonekeeper leaves records it does not manage alone, so it can share a zone with another tool, as long as that tool is set not to delete what it does not own.
