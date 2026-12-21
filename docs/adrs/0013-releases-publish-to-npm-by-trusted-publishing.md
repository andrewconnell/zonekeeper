---
number: "0013"
title: Releases publish to npm by trusted publishing, on the next dist-tag until v1
status: Accepted
approval_date: 2026-12-19
---

# Releases publish to npm by trusted publishing, on the next dist-tag until v1

## Context

### Problem

Each release must reach npm as the CLI, with the same version as the Action, and no long-lived npm token may exist. Before v1.0.0, a release must not become what `npm install @andrewconnell/zonekeeper` installs.

### Current State

- release-please cuts `vX.Y.Z` tags and GitHub Releases (ADR [0003](0003-one-release-unit-with-v-tags.md)).
- The package is `@andrewconnell/zonekeeper`, and `publishConfig.tag` is `next`. The publish job passes it as `--tag`, because npm 11 ignores `publishConfig.tag` and publishes to `latest`. The unscoped `zonekeeper` `0.0.1` was an earlier name-hold, now deprecated.
- The Action runs from the committed bundle at a tag (ADR [0012](0012-edit-token-lives-in-a-main-only-environment.md)).
- Claude Code sessions cannot run `npm publish` or `npm dist-tag`.

### Goals

1. No npm token stored in the repository, an environment or a person's machine.
1. Every published version carries a provenance statement that links it to its commit and workflow run.
1. `latest` moves only when v1.0.0 is launched deliberately.

### Constraints & Considerations

- npm trusted publishing is configured on a package that already exists, so the first version of the scoped package is published by hand.
- Trusted publishing needs npm 11.5.1 or later.
- A release job that restores a dependency cache can publish what a poisoned cache holds.

### Options Considered

1. **Trusted publishing (OIDC) from the release workflow (chosen).** No secret exists, and provenance is automatic.
1. A granular npm automation token in a secret. It is long-lived and can leak.
1. Publishing by hand after each release. Versions drift from tags, and there is no provenance.

## Decision

- A `publish-npm` job in `release-please.yml` runs after release-please creates a release. It runs in the `npm-publish` environment, with `id-token: write` on that job only, checks out the release commit, installs without a cache, and runs `npm publish --provenance`.
- The npm trusted publisher names the repository, `release-please.yml` and the `npm-publish` environment.
- `publishConfig.tag` stays `next` until v1.0.0. Moving `latest` is a person's step at the launch. See the amendment below.
- The job fails when `package.json` and the release tag disagree, and does nothing when the version is already on npm, so a re-run is safe.
- A `move-major-tag` job points `v<major>` (`v0` until v1.0.0) at each release with the release-please App token. Docs and `init` still pin a full SHA.
- The npm package leaves out `dist/action/`: GitHub runs the Action from the repository, never from npm.

## Consequences

### Positive

- No npm credential exists to steal or rotate.
- A user can verify where any published version was built.
- A pre-1.0 release cannot reach users who install `zonekeeper` without a tag.
- The package is 37.5 kB, not 154 kB.

### Negative

- Until the trusted publisher is configured on npmjs.com, `publish-npm` fails on each release. The tag and the GitHub Release are not affected.
- Pre-1.0 users must install `@andrewconnell/zonekeeper@next`.

## Amendment — 2026-12-21 (#10)

v1.0.0 publishes to `latest` through the same job, instead of a person moving the dist-tag by hand.

- `publishConfig.tag` is `latest`. The pull request that changes it carries a `Release-As: 1.0.0` footer, so the release it triggers is v1.0.0 and lands on `latest` in one step, with provenance.
- No person runs `npm dist-tag`. The trusted publisher keeps **Allow npm dist-tag** unticked: a publish with `--tag latest` needs only **Allow npm publish**.
- `next` stays on the last 0.x release.
- `move-major-tag` creates `v1` at v1.0.0 and moves it on each 1.x release.

## References

- Issue: [#10](https://github.com/andrewconnell/zonekeeper/issues/10)
- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)
