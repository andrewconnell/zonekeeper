---
number: "0002"
title: Cloudflare only, with no hosted infrastructure
status: Accepted
approval_date: 2026-12-12
---

# Cloudflare only, with no hosted infrastructure

## Context

### Problem

A DNS-as-code tool can aim at many providers and can run as a service. Each choice widens what the project must support and what a cautious user must trust.

### Current State

- The engine being ported (`infra/cf-dns`) speaks only the Cloudflare DNS records API.
- The maintainer's zones, and the launch audience, run DNS on Cloudflare.

### Goals

1. Do one provider well enough that its edge cases are handled, not rediscovered.
1. Ask the user to trust nothing beyond their own repo and their own Cloudflare tokens.

### Constraints & Considerations

- Cloudflare tokens are scoped to zones, and one token can cover zones in several accounts.
- The edit token must never be reachable from a pull request job, which is easier to show when the whole workflow lives in the user's repo.

### Options Considered

**Option 1: Cloudflare only, run in the consumer's Actions or on the user's machine (chosen).**

- Summary: a JavaScript Action and an npm CLI; no service, account or App run by Zonekeeper.
- Pros: the smallest trust surface; nothing to operate; one API to get right.
- Cons: users of other providers are out of scope.

**Option 2: multi-provider.**

- Summary: a provider abstraction from day one.
- Pros: wider audience.
- Cons: each provider's quirks (SVCB encoding, read-only records, PATCH semantics) multiply the work; DNSControl and OctoDNS already serve this need.

**Option 3: a hosted service or GitHub App.**

- Summary: Zonekeeper holds tokens or runs jobs on the user's behalf.
- Pros: less YAML in the consumer repo.
- Cons: the user must trust a third party with DNS edit tokens, which is the opposite of the pitch.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | Cloudflare-only is a positioning choice, not a gap. No hosted component keeps the token story visible in the user's own workflow file. |
| Rejected Alternatives | Option 2 dilutes the edge-case work; Option 3 contradicts the trust model |
| Key Assumptions | Each zone has exactly one owning repo |
| Implementation Outline | Cloudflare API calls stay behind one internal module (#2, #3), so a second provider remains possible later, with no promise |
| Approval | 2026-12-12 |

Out of scope in v1: other DNS providers, zone settings (DNSSEC enablement, SSL mode), redirects, page rules, Workers routes, shared ownership of a zone across repos, a reusable workflow, a GitHub App, and any hosted service. DNSSEC status is reported, never changed.

## Consequences

Positive Impacts:

- Nothing to run, bill or secure on Zonekeeper's side.
- A reviewer can see which job holds which token in the consumer's workflow.

Trade-Offs:

- When the recommended workflow shape changes, consumers re-run `zonekeeper init --workflow` or edit by hand.

Risks & Mitigations:

- Provider-specific code leaks through the engine and blocks a later second provider → all Cloudflare calls go through one module.

Follow-Up Actions:

- None.

## References

- PR: [#13](https://github.com/andrewconnell/zonekeeper/pull/13)
- Design: [`docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md`](../superpowers/specs/issue-1333-20261212-zonekeeper-design.md), *Non-goals*, *Constraints*, *How a consumer repo calls it*
