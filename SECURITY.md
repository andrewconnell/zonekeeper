# Security policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's private vulnerability reporting: open the repository's Security tab, choose **Report a vulnerability**, and describe the issue. Do not open a public issue or pull request for a vulnerability.

Include what you found, the version or commit, steps to reproduce, and the impact you see. Expect an acknowledgment within a few days. Fixes ship as a normal release, and the advisory credits the reporter unless you ask otherwise.

## Scope

Zonekeeper runs in the user's own GitHub Actions and on the user's own machine, with the user's own Cloudflare tokens. Reports about the code in this repository are in scope: the engine, the CLI, the Action, the workflow `zonekeeper init` generates, and this repo's CI workflows. Of particular interest is anything that lets Zonekeeper write or delete a record not declared `managed: true`, apply something other than the reviewed plan, or expose the edit token to a pull request job. The [security model](docs/security-model.md) describes what Zonekeeper promises and how the Action keeps those promises.

Never include real tokens, Cloudflare zone or account ids, or real zone data in a report.
