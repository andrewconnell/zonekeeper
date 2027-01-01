# Build, code & release

**This is the master reference for how a change gets from a pull request to a release.** It covers commit conventions, versioning, tests, skip markers, publishing, the one-time repository settings, and recovery from the failure modes a release train can fall into.

Related docs: [`CLAUDE.md`](../CLAUDE.md) for architecture and commands, [`docs/adrs/`](adrs/) for the decisions behind all of it.

## The whole flow

Every push to `main` runs the tests and release-please. release-please works out whether a version should be cut. A release is a tag, a GitHub Release, a move of the floating major tag and an npm publish. The one deployment is the product site: `site-pages.yml` publishes `site/` to GitHub Pages on pushes to `main` that touch it, independent of any release (section 5).

```mermaid
flowchart TD
    A["Open a PR<br/>Conventional Commit title"] --> B["version-advisor comments<br/>the predicted bump"]
    B --> C["Squash-merge to main<br/>title becomes the commit"]
    C --> D{"Is the title a<br/>bumping type?"}
    D -->|"chore · docs · refactor<br/>style · test · ci · build"| E["No version change"]
    D -->|"feat · fix · perf<br/>revert · !"| F["release-please opens or<br/>updates the release PR"]
    F --> G["You merge the release PR"]
    G --> H["release-please cuts the<br/>vX.Y.Z tag + GitHub Release"]
    H --> I["move-major-tag points<br/>v1 at the release"]
    H --> J["publish-npm publishes to the<br/>latest dist-tag with provenance"]
```

## 1. Code

Conventional Commits.

- Title is at most 50 characters, with no Gitmoji and no emoji: `build: add package and toolchain`
- Body as bullets: short statements, lowercase first character, lines at most 72 characters
- Footer trailers link work items: `closes #123` (task), `fixes #123` (bug), `related #123` (contributes to)

The **title decides the version**, because merges are squashed and release-please reads the squash commit. The repo allows squash merges only, takes the squash title from the PR title, deletes the branch on merge, and gives workflows a read-only default token. A refactor that changes observable behavior must be titled `fix:` or `feat:`. Titled `refactor:`, it ships silently unversioned.

## 2. Versioning

The package is one release unit (ADR [0003](adrs/0003-one-release-unit-with-v-tags.md)): component `zonekeeper`, root `.`, tags `vX.Y.Z` with no component prefix. The npm CLI and the GitHub Action are the same package and share one version. release-please runs in manifest mode, so there is one standing release PR.

| Commit type | Bump |
| --- | --- |
| `feat` | minor |
| `fix`, `perf`, `revert` | patch |
| `!` suffix or `BREAKING CHANGE:` footer | major (minor before 1.0, through `bump-minor-pre-major`) |
| `chore`, `docs`, `refactor`, `style`, `test`, `ci`, `build` | **none** |

A commit set containing only non-bumping types produces **no release at all**, not a patch. v1.0.0 is cut deliberately (section 5), never by a breaking change landing before launch.

**What counts toward the release** is decided by path, then filtered by commit type. `exclude-paths` removes `docs/`, `.claude/` and `.superpowers/` from the release. The commit type decides the bump, and `exclude-paths` only subtracts: a path being listed is not what causes a bump, and a `docs:` change under a listed path still bumps nothing.

Exclusion is **directory-prefix only**. release-please matches `<path>/`, never file equality, so a root-level file like `README.md` cannot be path-excluded. What keeps a docs-only edit to it from cutting a release is the commit type.

Preview a bump locally:

```bash
node scripts/which-units.mts --base origin/main --head HEAD --title "fix: handle empty zone file"
node scripts/which-units.mts --check-paths   # every configured path still exists
node scripts/which-units.mts --pending --unit .   # bumping commits since the last vX.Y.Z tag
```

Use `origin/main`, not a local `main`. A stale local ref moves the merge-base and pulls unrelated commits into the diff.

## 3. Tests

Tests gate pull requests (ADR [0006](adrs/0006-tests-gate-prs.md)). Every PR and every push to `main` runs:

| Workflow | Job (required check) | What it runs |
| --- | --- | --- |
| `test-package.yml` | `package-tests` | type-check, build, bin smoke test and `test:coverage` (100% floor) on Node 22.x and 24.x |
| `test-scripts.yml` | `Run scripts/ unit tests` | `typecheck:scripts` and `test:scripts`: the repo guards and tooling tests |
| `test-scripts.yml` | `Lint workflows with actionlint` | actionlint over `.github/workflows`, from a pinned, checksum-verified release |
| `test-scripts.yml` | `Audit workflows with zizmor` | zizmor at medium severity and above |
| `test-scripts.yml` | `Verify workflow lockfile` | `gh actions-lock --verify` |

`version-advisor.yml` comments the predicted bump on every PR and fails when a change to versioned paths has a title that is not a Conventional Commit.

The product site in `site/` has its own workflows, none of them required checks ([`site.md`](site.md#ci-deploy-and-scans)):

| Workflow | Runs on | What it runs |
| --- | --- | --- |
| `test-site.yml` | PRs and pushes to `main` that touch `site/`, and by hand | type-check, unit tests and build, then the linux visual snapshots in the Playwright container; by hand with `update_snapshots`, it uploads the changed linux baselines as an artifact |
| `site-pages.yml` | pushes to `main` that touch `site/`, and by hand | the same unit gate, then a deploy of `site/dist` to GitHub Pages, then `site-agent-checks.yml` |
| `site-agent-checks.yml` | weekly, by hand, and after each Pages deploy | the IsItAgentReady and afdocs scans of the live site, reported in the job summary |
| `site-monitor.yml` | daily, and by hand | checks the live page and agent files answer 200, the page has the shared Worker's headers and markdown, `http://` redirects to `https://`, and the TLS certificate has more than 14 days left; a failure opens or comments on the "Product site check failed" issue, and the next pass closes it |

`test-site.yml` and `site-pages.yml` are path-filtered, and a required check that never reports leaves a PR pending, so the ruleset does not require them. `site-pages.yml` runs the unit gate again before it deploys.

## 4. Skip markers

| Marker | Skips | Where it's valid |
| --- | --- | --- |
| `[skip ci]` | everything | Hand-written commits. **Never** on a release PR or commit: it would skip release-please's own release job, so no tag and no GitHub Release. |

`[skip ci]` is the only skip marker.

**A release PR title carries no bracket group:** `chore: release${component} ${version}`, which renders as `chore: release 0.1.0` because the tag carries no component. release-please re-parses its own generated title on merge to recover the version to tag, and the parser shipped in every published action (v4 to v5) escapes only the *first* `[` and `]`. A second group compiles as a regex character class and the anchored pattern can never match. `scripts/release-title-pattern.test.mts` round-trips the configured pattern through the shipped parser as a regression guard.

## 5. Publishing

ADR [0013](adrs/0013-releases-publish-to-npm-by-trusted-publishing.md) records the decision. When release-please creates a release, two more jobs in `release-please.yml` run:

| Job | What it does | Credential |
| --- | --- | --- |
| `move-major-tag` | Points `v<major>` at the release commit, so `uses: andrewconnell/zonekeeper@v1` follows the newest 1.x release. Docs and `init` pin a full SHA. | the release-please App token, `contents: write` |
| `publish-npm` | Checks out the release commit, installs without a cache, and runs `npm publish --provenance` in the `npm-publish` environment. It fails when `package.json` and the tag disagree, and does nothing when the version is already on npm. | none stored: npm trusts the workflow through OIDC (`id-token: write` on this job only) |

`publishConfig.tag` is `latest`, and the publish job passes it to npm as `--tag`, because npm 11 ignores `publishConfig.tag` on its own. The publish job fails when `publishConfig.tag` is missing. The `next` dist-tag stays on the last 0.x release. The package is `@andrewconnell/zonekeeper`; its command is `zonekeeper`. The unscoped `zonekeeper` on npm is a deprecated `0.0.1` name-hold. The npm package leaves out `dist/action/`: GitHub runs the Action from the repository at its tag.

**The Marketplace** lists the Action from a GitHub Release. The listing name is `Zonekeeper DNS for Cloudflare`, from `name:` in `action.yml`. A person lists it once, by editing a release on GitHub and selecting **Publish this Action to the GitHub Marketplace**. Later releases update the listing.

**A forced version** comes from a `Release-As: X.Y.Z` footer in a squash commit's body. release-please opens the release PR at that version whatever the commit type. Use it only to force a version the commit types would not produce.

**The product site** deploys from `site-pages.yml`, not from a release. Its `deploy` job alone gets `pages: write` and `id-token: write`, in the `github-pages` environment, and the build job installs without a dependency cache, so a poisoned cache cannot ship in the site. `release-please-config.json` excludes `site`, so a site change never cuts a release.

`.claude/settings.json` denies `npm publish`, `npm unpublish`, `npm dist-tag` and `npm deprecate` to Claude Code sessions, so a person runs any of these by hand.

## 6. Runbook

**Ship a change.** Open a PR with a Conventional Commit title, read the version-advisor comment, squash-merge, and if it bumped, merge the release PR that appears.

**Check what merging the release PR would close.** release-please renders `related #N` trailers as `closes #N` in the release PR body. Before merging, run `gh pr view <n> --json closingIssuesReferences` so the merge does not close an issue that is not done.

**Rotate the release-please App key.** Generate a new key on the App's settings page, run `gh secret set CI_RELEASE_PLEASE_APP_PRIVATE_KEY < key.pem`, then delete the old key.

### Repository settings (one-time bootstrap)

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
```

1. Allow squash merges only, take the squash title from the PR, delete branches on merge, and turn off the wiki and projects.

   ```bash
   gh api -X PATCH repos/$REPO -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=COMMIT_MESSAGES -F delete_branch_on_merge=true -F has_wiki=false -F has_projects=false
   ```

1. Enable Actions, require SHA pinning for third-party actions, and limit the default token to read access.

   ```bash
   gh api -X PUT repos/$REPO/actions/permissions -F enabled=true -f allowed_actions=all -F sha_pinning_required=true
   gh api -X PUT repos/$REPO/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
   gh api -X PUT repos/$REPO/actions/permissions/fork-pr-contributor-approval -f approval_policy=first_time_contributors
   gh api -X PUT repos/$REPO/actions/permissions/artifact-and-log-retention -F days=60
   ```

1. Enable secret scanning and push protection, then turn on private vulnerability reporting.

   ```bash
   gh api -X PATCH repos/$REPO --input - <<< '{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}'
   gh api -X PUT repos/$REPO/private-vulnerability-reporting
   ```

1. Create the `Lockdown main` ruleset on the default branch. The JSON body is pretty-printed here, and `--input -` reads it from the heredoc.

   ```bash
   gh api -X POST repos/$REPO/rulesets --input - <<'EOF'
   {
     "name": "Lockdown main",
     "target": "branch",
     "enforcement": "active",
     "conditions": {
       "ref_name": {
         "include": ["~DEFAULT_BRANCH"],
         "exclude": []
       }
     },
     "bypass_actors": [
       {
         "actor_id": 5,
         "actor_type": "RepositoryRole",
         "bypass_mode": "always"
       }
     ],
     "rules": [
       { "type": "non_fast_forward" },
       { "type": "required_signatures" },
       {
         "type": "pull_request",
         "parameters": {
           "required_approving_review_count": 0,
           "dismiss_stale_reviews_on_push": false,
           "require_code_owner_review": false,
           "require_last_push_approval": false,
           "required_review_thread_resolution": false,
           "allowed_merge_methods": ["squash"]
         }
       },
       {
         "type": "required_status_checks",
         "parameters": {
           "strict_required_status_checks_policy": false,
           "do_not_enforce_on_create": false,
           "required_status_checks": [
             { "context": "Run scripts/ unit tests" },
             { "context": "Lint workflows with actionlint" },
             { "context": "Audit workflows with zizmor" },
             { "context": "Verify workflow lockfile" },
             { "context": "package-tests" }
           ]
         }
       }
     ]
   }
   EOF
   ```

   > [!NOTE]
   > Required checks match the job's display `name:`, not its job id. If a job in `test-scripts.yml` or `test-package.yml` is renamed, update the ruleset in the same PR, or the check stays pending and blocks every merge.

1. Install the release-please GitHub App on this repository by hand. Then set the variable `CI_RELEASE_PLEASE_APP_CLIENT_ID` and the secret `CI_RELEASE_PLEASE_APP_PRIVATE_KEY`.

1. Limit the `npm-publish` environment to `main`, where the release workflow runs, so a workflow edited on another branch cannot publish. The first `publish-npm` run creates the environment if it does not exist yet.

   ```bash
   gh api -X PUT repos/$REPO/environments/npm-publish --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
   gh api -X POST repos/$REPO/environments/npm-publish/deployment-branch-policies -f name=main -f type=branch
   ```

1. Publish the first version of `@andrewconnell/zonekeeper` by hand, because npm adds a trusted publisher only to a package that exists. Publish from an up-to-date `main` whose `src/` matches the newest release tag (`git diff --stat <tag> -- src schema` prints nothing). A release tag older than the rename still names the unscoped package. Then deprecate the unscoped name-hold.

   ```bash
   git switch main && git pull
   git diff --stat "$(gh release view --json tagName -q .tagName)" -- src schema   # prints nothing
   npm ci
   npm login
   npm publish --tag next           # builds through prepublishOnly; npm 11 ignores publishConfig.tag
   npm deprecate zonekeeper@0.0.1 "renamed to @andrewconnell/zonekeeper"
   ```

1. On npmjs.com, open the `@andrewconnell/zonekeeper` package settings and add a trusted publisher: GitHub Actions, organization or user `andrewconnell`, repository `zonekeeper`, workflow `release-please.yml`, environment `npm-publish`. Under **Allowed actions**, tick **Allow npm publish** and leave **Allow npm dist-tag** unticked. Then, under **Publishing access**, select **Require two-factor authentication and disallow tokens**.

1. Set up GitHub Pages for the product site: choose **GitHub Actions** as the Pages source, verify `andrewconnell.com` at the account level (Settings, Pages, Verified domains), add the `zonekeeper` CNAME to the zone file in andrewconnell/andrewconnell.com, then set the custom domain `zonekeeper.andrewconnell.com` and enable **Enforce HTTPS** once the certificate is issued. The record goes through Cloudflare only after that ([`site.md`](site.md#how-the-site-is-served)). The first `site-pages.yml` run creates the `github-pages` environment.

1. Set the site's analytics ids as repository variables. Each is optional, and an unset one leaves its system off ([`site.md`](site.md#when-the-page-carries-analytics)).

   ```bash
   gh variable set AHREFS_ANALYTICS_ID --repo $REPO --body '<data-key>'
   gh variable set AZURE_APPINSIGHTS_CONNECTION_STRING --repo $REPO --body '<connection-string>'
   gh variable set CLOUDFLARE_WEB_ANALYTICS_TOKEN --repo $REPO --body '<token>'
   gh variable set GOOGLE_ANALYTICS_ID --repo $REPO --body '<measurement-id>'
   gh variable set MICROSOFT_CLARITY_ID --repo $REPO --body '<project-id>'
   ```

1. Confirm the ruleset and the merge settings took effect.

   ```bash
   gh api repos/$REPO/rulesets
   gh repo view $REPO --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge
   ```

## 7. Failure modes

**A release train stalls silently.** Symptom: the release PR merged, `.release-please-manifest.json` and the changelog updated, but there is no git tag and no GitHub Release, the PR is stuck on `autorelease: pending`, and the workflow still reports `success`. Cause: release-please could not re-parse the merged PR's title, either through a title pattern with two bracket groups or through **hand-editing a release PR title before merging**. Don't retitle release PRs. Recovery: push the missing tag by hand on the merged release commit (`git tag vX.Y.Z <release-commit> && git push origin vX.Y.Z`), then create the GitHub Release for it (`gh release create vX.Y.Z --generate-notes`).

**`which-units --pending` exits 2 with "could not verify tag".** The manifest names a version with no `vX.Y.Z` tag. The `0.0.1` name-hold has no tag until one is pushed by hand; every later version gets its tag from release-please. Cut or push the missing tag rather than guessing.

**release-please fails at the token step.** The job authenticates as a GitHub App, so a failure at `Create the release-please App token` means the App or its settings are wrong, and no release PR or tag gets made until it is fixed. The App needs **Contents** and **Pull requests** read and write, must be installed on this repo, and its client ID and private key live in `CI_RELEASE_PLEASE_APP_CLIENT_ID` and `CI_RELEASE_PLEASE_APP_PRIVATE_KEY`. The token step requests only those two scopes. Requesting a scope the App lacks fails token creation outright.

**`publish-npm` fails with a 404 or "unable to authenticate".** npm has no trusted publisher for this workflow, it names a different repository, workflow file or environment, or its allowed actions leave out **Allow npm publish**. npm then uploads without credentials and reports a 404 for the package. The step logs verbosely, so the trusted publishing exchange shows in the log. Fix it on npmjs.com (section 6), then re-run the failed job: it publishes the version the release tagged, and skips it when it is already on npm.

## Reference

- ADRs: [0003](adrs/0003-one-release-unit-with-v-tags.md) (release unit and tags), [0006](adrs/0006-tests-gate-prs.md) (tests), [0007](adrs/0007-least-privilege-workflows-and-zizmor.md) (workflow security), [0008](adrs/0008-workflow-dependencies-are-locked-in-actions-lock.md) (lockfile)
- Config: `release-please-config.json`, `.release-please-manifest.json`
- Tooling: `scripts/which-units.mts`, `scripts/release-title-pattern.test.mts`
