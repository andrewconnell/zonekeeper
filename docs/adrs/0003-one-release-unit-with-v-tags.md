---
number: "0003"
title: One release unit for the CLI and the Action, tagged vX.Y.Z
status: Accepted
approval_date: 2026-12-12
---

# One release unit for the CLI and the Action, tagged vX.Y.Z

## Context

### Problem

Zonekeeper ships as an npm CLI and as a GitHub Action. Each needs a version, and Action consumers pin a tag or SHA with `uses:`. The question is how many release units there are and what their tags look like.

### Current State

- Slingshot, whose conventions this repo copies, uses one release-please unit with tags `slingshot@x.y.z` (its ADR 0002).
- The Marketplace and `uses: owner/repo@ref` expect plain `vX.Y.Z` tags, plus a floating major tag such as `v1`.
- The npm name `zonekeeper` was unclaimed on 2026-12-12 and is held with a hand-published `0.0.1` under the `next` dist-tag.

### Goals

1. The CLI and the Action can never drift apart.
1. Tags are the form `uses:` and the Marketplace expect.
1. The release process matches Slingshot's: release-please manifest mode, one standing release PR, squash-merge titles decide the bump.

### Constraints & Considerations

- release-please's `include-component-in-tag: false` drops the component from both the tag and the release PR title.
- Before 1.0, a breaking change would otherwise jump straight to 1.0.0, which is the launch milestone.

### Options Considered

**Option 1: one unit, one package, tags `vX.Y.Z` (chosen).**

- Summary: the npm package is also the Action; component `zonekeeper`, root `.`, no component in the tag.
- Pros: one tag covers both; the form the Marketplace expects; one standing release PR.
- Cons: a CLI-only change also moves the Action's version.

**Option 2: Slingshot's tag form, `zonekeeper@x.y.z`.**

- Summary: copy the config unchanged.
- Pros: identical config to Slingshot.
- Cons: `uses: andrewconnell/zonekeeper@zonekeeper@1.0.0` is awkward and the Marketplace expects `vX.Y.Z`.

**Option 3: separate units for the CLI and the Action.**

- Summary: two packages, two tags.
- Pros: independent versions.
- Cons: the two can drift, which is exactly what the single package prevents.

## Decision

| Item | Description |
| --- | --- |
| Chosen Solution | Option 1 |
| Rationale | One tag that both `uses:` and npm can name keeps the CLI and the Action identical |
| Rejected Alternatives | Option 2: tag form fights the Marketplace; Option 3: drift |
| Key Assumptions | The Action and the CLI share the engine and always ship together |
| Implementation Outline | `release-please-config.json` with `include-component-in-tag: false`, `include-v-in-tag: true`, `bump-minor-pre-major: true`; `.release-please-manifest.json` at `0.0.1`; `scripts/which-units.mts` reads the tag shape from the config |
| Approval | 2026-12-12 |

The rules:

- **One unit:** component `zonekeeper`, root `.`, tags `vX.Y.Z`, version in the root `package.json`. A floating major tag (`v0`, then `v1`) follows each release (ADR [0013](0013-releases-publish-to-npm-by-trusted-publishing.md)); docs and `zonekeeper init` always pin by SHA.
- **Manifest mode.** `feat` is minor, `fix`, `perf` and `revert` are patch, `!` or `BREAKING CHANGE:` is major, and `chore`, `docs`, `refactor`, `style`, `test`, `ci` and `build` do not bump.
- **`bump-minor-pre-major`.** Before 1.0 a breaking change bumps the minor. v1.0.0 is cut deliberately with `release-as` when the launch criteria in [#12](https://github.com/andrewconnell/zonekeeper/issues/12) are met.
- **Squash-only merges** and a **GitHub App token** for release-please, as in Slingshot: a tag or merge made with `GITHUB_TOKEN` triggers no other workflow, and the App requests only Contents and Pull requests.
- **The release PR title carries no bracket group:** `chore: release${component} ${version}`, which renders as `chore: release 0.1.0`. A guard test round-trips it through the shipped parser. Never retitle a release PR.
- **npm:** the package is `@andrewconnell/zonekeeper`, and each release is published by trusted publishing to the `next` dist-tag (ADR [0013](0013-releases-publish-to-npm-by-trusted-publishing.md)). The unscoped `zonekeeper` `0.0.1` is a deprecated name-hold.

## Consequences

Positive Impacts:

- `uses: andrewconnell/zonekeeper@<sha> # v1.2.3` and `npx @andrewconnell/zonekeeper@1.2.3` name the same code.
- Pre-1.0 breaking changes cannot cut 1.0.0 by accident.

Trade-Offs:

- `scripts/which-units.mts` differs from Slingshot's copy in how it builds the last-release tag and in honouring `bump-minor-pre-major`.

Risks & Mitigations:

- A release config change stalls the train silently → the title round-trip guard and `which-units --check-paths` run on every PR.

Follow-Up Actions:

- [#10](https://github.com/andrewconnell/zonekeeper/issues/10): the Marketplace listing, and v1.0.0 with npm `latest`.

## References

- PR: [#13](https://github.com/andrewconnell/zonekeeper/pull/13)
- Design: [`docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md`](../superpowers/specs/issue-1333-20261212-zonekeeper-design.md), *How the Action is packaged*, *Release and distribution*
- Release process: [`docs/build-code-release.md`](../build-code-release.md)
