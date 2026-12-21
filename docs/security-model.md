# Security model

Zonekeeper holds a token that can rewrite a zone carrying mail. This page lists what keeps that token away from untrusted code and what keeps an apply to the change a person reviewed. To report a vulnerability, see the [security policy](../SECURITY.md).

## What Zonekeeper promises

1. It never writes or deletes a record that is not declared `managed: true`.
1. It deletes a record only when its declaration says `state: absent`. Removing a line from a zone file deletes nothing.
1. An apply on `main` writes only the plan a pull request showed, checked by fingerprint.
1. The edit token is never available to a job that runs code from a pull request.
1. Nothing runs outside your repository's GitHub Actions, your machine and the Cloudflare API. There is no hosted service and no account.

## Which job holds which token

The workflow `zonekeeper init` writes has three jobs. Each declares its own permissions, and each gets only the token it needs.

| Job | Trigger | Cloudflare token | GitHub permissions |
| --- | --- | --- | --- |
| `plan` | `pull_request` | `ZONEKEEPER_<NAME>_READ` | `contents: read`, `pull-requests: write` |
| `apply` | `push` to `main`, or `workflow_dispatch` with `allow-unreviewed` | `ZONEKEEPER_<NAME>_EDIT` | `contents: read`, `pull-requests: read` |
| `drift` | daily `schedule`, or `workflow_dispatch` | `ZONEKEEPER_<NAME>_READ` | `contents: read`, `issues: write` |

The workflow sets `permissions: contents: read` at the top, and every checkout sets `persist-credentials: false`, so no step keeps a Git credential on disk.

Create the two Cloudflare tokens as custom tokens limited to the zones they serve:

| Token | Cloudflare permission |
| --- | --- |
| `ZONEKEEPER_<NAME>_READ` | `Zone` → `DNS` → `Read` |
| `ZONEKEEPER_<NAME>_EDIT` | `Zone` → `DNS` → `Edit` |

Neither token needs a `Zone` → `Zone` permission or any account permission. A leaked read token exposes the records, which DNS publishes anyway, and nothing else.

## Where the edit token lives

The `apply` job declares `environment: zonekeeper-apply`. Store the `_EDIT` secrets in that environment, and limit the environment's deployment branches to `main`. GitHub gives an environment's secrets only to a job running on an allowed branch, so a workflow edited on a pull request branch cannot read the edit token, even when it declares the environment.

Store the `_READ` secrets as repository secrets, because the `plan` job runs on pull request branches.

`init` prints the `gh` commands that create the environment, its branch policy and the secrets.

> [!WARNING]
> In a private repository, environment branch rules need a paid GitHub plan. Without one, the `_EDIT` secrets have to be repository secrets. The workflow still works, but anyone who can push a branch can read the edit token through an edited workflow.

## Why forks get no plan

A pull request from a fork, or one opened by Dependabot, runs without the repository's secrets. The `plan` job then validates the zone files, writes the job summary, and skips the plan, because it has no read token. A maintainer who wants a plan for that change pushes it to a branch in the repository.

## Why `pull_request_target` is never used

`pull_request_target` runs with the repository's secrets and a write token, in the context of the base branch, for pull requests from forks. A workflow that checks out the pull request's code under that trigger hands the secrets to code nobody reviewed. Zonekeeper's workflow uses `pull_request` only. The Action posts a plan comment only on a `pull_request` event, so a plan run under any other trigger can never become the reviewed plan an apply trusts.

## How an apply stays on the reviewed plan

The plan comment ends with a fingerprint: `zk1:` and a SHA-256 over every managed change in every zone. Each entry covers the zone, the action, the record, the changed fields, the desired value, the live record's id and its current live value.

On a push to `main`, the `apply` job:

1. Refuses to run on any ref but `refs/heads/main`, before it reads a token.
1. Reads every zone and saves it as a snapshot, then plans from the snapshot.
1. Exits with success when there is no managed change.
1. Finds the pull request whose merge commit is the pushed commit.
1. Takes the newest plan comment on it that `github-actions[bot]` wrote and that nobody else edited, and reads the fingerprint from the marker that ends the comment.
1. Stops before any write when there is no such pull request or comment, or when the fingerprints differ.
1. Applies the managed changes: creates, then updates, then deletes. Then it plans again and fails if a managed change remains.

The checks close these gaps:

- **A forged comment:** a comment from any other account, or one a person edited, is ignored. A user account named `github-actions` does not pass, because the check reads the author's account type.
- **A forged marker:** `<` in zone file text is escaped in the comment, so a protected reason cannot add a marker or hide part of the plan.
- **A dashboard edit after review:** the fingerprint covers each managed record's current live value, so an edit in the Cloudflare dashboard to a record with a pending change makes the fingerprints differ.
- **Another merge first:** when two pull requests change the same zone, the second apply sees a plan its review did not show, and stops.

The fingerprint covers only managed changes. A change to a protected or undeclared record does not block an apply, because Zonekeeper never writes those.

When the fingerprints differ, the job summary shows the current plan. The README's [When an apply stops](../README.md#when-an-apply-stops) says what to do next.

## The snapshot artifact

Before it plans, the `apply` job saves every zone's live records as `<zone>.json`. The workflow uploads them as the `zonekeeper-snapshots-<run id>-<attempt>` artifact, also when the apply fails, and keeps them for 90 days. A snapshot records the zone as it was before the write, and is the source for a rollback. See [Roll back from a snapshot](recipes.md#roll-back-from-a-snapshot).

## Drift

The `drift` job plans every zone each day with the read token. For each zone that differs from its file, it keeps one open issue named `Zonekeeper: drift in <zone>`, and it closes the issue when the zone is clean. Drift never writes to Cloudflare.

## The Action itself

- `init` pins the Action to a full commit SHA, with the release tag as a comment. A tag can move, a SHA cannot. The floating major tag (`v1`) exists for people who choose convenience over the pin.
- The Action is one committed, bundled file. A run installs nothing from a package registry.
- The npm package is published from this repository's release workflow by trusted publishing, with a provenance statement, and no long-lived npm token exists.
- The Action's only runtime dependencies are a schema validator and a YAML parser.
