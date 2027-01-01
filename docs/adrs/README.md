# ADR Index & Summary

> **Purpose**: Quick reference for locating Architecture Decision Records without reading every document.

Architecture decisions for Zonekeeper. Use the [template](0000-adr-template.md) for new records. Name files `####-description.md`, all lowercase, dashes between words. Next number is the highest existing plus one.

---

## Architecture

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0001](0001-three-state-record-safety-model.md) | Three-state record safety model with deletion only by explicit state | Accepted | managed, protected, undeclared, Cloudflare-owned, `state: absent`, reviewed-plan fingerprint, no deletion by omission |
| [0002](0002-cloudflare-only-no-hosted-infrastructure.md) | Cloudflare only, with no hosted infrastructure | Accepted | one provider, one API module, no service, no GitHub App, consumer-owned workflow |
| [0009](0009-promote-edits-the-yaml-token-stream.md) | Promote edits the zone file's YAML tokens in place | Accepted | `promote`, CST, layout preservation, comments, reviewable diff |
| [0010](0010-import-covers-only-supported-record-types.md) | Import covers only the record types the zone file can describe | Accepted | `import`, skipped records, undeclared, PTR, TLSA, `dohpath` |
| [0011](0011-apply-trusts-only-the-bot-posted-plan-fingerprint.md) | Apply trusts only the plan fingerprint the bot posted on the merged pull request | Accepted | reviewed-plan fingerprint, `zk1:`, plan comment, `github-actions[bot]`, GraphQL editor, `merge_commit_sha`, break-glass |

## Build & release

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0003](0003-one-release-unit-with-v-tags.md) | One release unit for the CLI and the Action, tagged vX.Y.Z | Accepted | release-please manifest mode, `vX.Y.Z`, no component in tag, `bump-minor-pre-major`, `0.0.1` name-hold, GitHub App token |
| [0006](0006-tests-gate-prs.md) | Tests gate every pull request | Accepted | `test-package.yml`, Node 22 and 24, coverage, `package-tests`, required checks |
| [0013](0013-releases-publish-to-npm-by-trusted-publishing.md) | Releases publish to npm by trusted publishing, on the next dist-tag until v1 | Accepted | `publish-npm`, OIDC, `--provenance`, `npm-publish` environment, `next` dist-tag, floating `v0`/`v1` tag, no `dist/action` in the package |

## Product site

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0014](0014-the-site-uses-the-shared-consent-script.md) | The product site uses andrewconnell.com's shared consent script | Accepted | cookie banner, on until a no, `consent.js`, GA4, Clarity, App Insights, repository variables, `SITE_ANALYTICS`, forks |
| [0015](0015-response-headers-come-from-a-shared-worker.md) | The product site's response headers come from a shared Worker | Accepted | GitHub Pages, Cloudflare, content policy, nonce, markdown on request, `Accept`, rollback, certificate |

## Conventions

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0004](0004-superpowers-plans-never-reach-main.md) | Superpowers plans never reach `main` | Accepted | plans, specs, `/squash-merge`, link the PR |
| [0005](0005-repository-code-is-typescript-only.md) | Repository code is TypeScript only | Accepted | `.mts`, Node type stripping, `tsc` to `dist/`, `erasableSyntaxOnly`, `typescript-only.mts` guard |

## Security

| ADR | Title | Status | Keywords |
| --- | --- | --- | --- |
| [0007](0007-least-privilege-workflows-and-zizmor.md) | Workflows get least privilege per job, and zizmor gates every change | Accepted | `permissions`, `persist-credentials`, `env:` indirection, zizmor, App token scopes |
| [0008](0008-workflow-dependencies-are-locked-in-actions-lock.md) | Workflow dependencies are locked in `actions.lock`, beside the SHA pins | Accepted | `actions.lock`, `gh actions-lock`, `--no-narrow`, `lock-local-deps`, SHA pins |
| [0012](0012-edit-token-lives-in-a-main-only-environment.md) | The edit token lives in a main-only environment, and the Action bundle is committed | Accepted | `zonekeeper-apply`, environment branch policy, `ZONEKEEPER_*_EDIT`, repository-secret fallback, `dist/action/index.js`, esbuild, bundle check |

---

## References

- Design: [`docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md`](../superpowers/specs/issue-1333-20261212-zonekeeper-design.md)
- Release process: [`docs/build-code-release.md`](../build-code-release.md)
- ADR rules: [`.claude/rules/ADR.md`](../../.claude/rules/ADR.md)
