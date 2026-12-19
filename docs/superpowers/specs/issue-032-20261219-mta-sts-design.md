# Recognize MTA-STS and TLS-RPT records

- Issue: [#32](https://github.com/andrewconnell/zonekeeper/issues/32)

## Intent

MTA-STS and TLS-RPT records already work as ordinary TXT, A, AAAA and CNAME records. Zonekeeper should name them on import, as it names SPF, DMARC and DKIM, and point out an MTA-STS setup that is half declared.

## Goals

- `import` gives `_mta-sts` TXT, the `mta-sts` host (A, AAAA or CNAME) and `_smtp._tls` TXT their own protected reasons, at the apex and on subdomains (`_mta-sts.sub`).
- A warning, never a failure, when a `_mta-sts` policy has no `mta-sts` host at the same level, when a host has no policy, when no TXT at the name is `v=STSv1` with an `id` of 1 to 32 letters or digits, or when more than one TXT starts with `v=STSv1` (RFC 8461 section 3.1: mail servers then ignore them all).
- A `_mta-sts` CNAME counts as the policy, because a provider can host it (RFC 8461 section 8.2). Its value is not checked.
- A wildcard A, AAAA or CNAME at the same level, or an NS record at `mta-sts`, counts as the host.
- A TXT value split into several quoted strings is joined before it is checked, as resolvers join it. The fields follow the RFC 8461 grammar.
- The README says the policy file is out of scope and that its `id=` changes with each policy change.

## Non-goals

- Fetching the policy file over HTTPS. Zonekeeper only reads DNS ([ADR 0002](../../adrs/0002-cloudflare-only-no-hosted-infrastructure.md)).
- Checking TLS-RPT values.

## Design

- `src/engine/mta-sts.ts` exports `mtaStsWarnings(zone): string[]`. Records with `state: absent` are ignored. Protected and managed records count alike.
- `buildPlan` appends the warnings to `plan.warnings`, so they reach the plan comment, the job summary, the drift issue and the CLI `plan`.
- `zonekeeper validate` prints each warning to stderr as `⚠ <file>: <message>`, and in Actions also as a `::warning file=<file>::` annotation. It still exits 0.

## Approaches

1. **Plan warnings plus `validate` output (chosen).** The reviewer sees the advice in the plan comment, where the review happens, and `validate` shows it locally.
1. A warning severity on validation diagnostics. Every caller of `validateZone` treats a diagnostic as a failure, so each would need changing, for advice that has no line to point at.
1. An error. A half-declared setup can be on its way across two pull requests, so failing would block a valid workflow.
