# zonekeeper

Cautious DNS-as-code for Cloudflare: a GitHub Action and CLI that cannot change a record you have not handed it.

> [!NOTE]
> Early pre-release. The engine is ported from the tool that runs a production mail domain's zone, and the CLI has one command so far: `zonekeeper validate <zone-file>...` checks a zone file against the schema and the zone rules, with no network access. Follow [#12](https://github.com/andrewconnell/zonekeeper/issues/12) for the road to v1.

## How it stays cautious

Every record in a zone is in exactly one state, and only one state is ever written:

| State | Source | Written? |
| --- | --- | --- |
| Managed | declared `managed: true` | Yes: create, update, or delete (`state: absent` only) |
| Protected | declared `managed: false`, with a non-empty `protected:` reason | Never. Differences are reported. |
| Undeclared | live record with no declaration | Never. Reported, never deleted. |
| Cloudflare-owned | live record the API marks read-only | Never. Listed once as information, never counted as drift. |

Nothing is deleted by omission: removing a line from a zone file deletes nothing. A pull request shows the exact plan, and the merge applies only that reviewed plan.

## Learn more

- [Founding design](docs/superpowers/specs/issue-1333-20261212-zonekeeper-design.md)
- [Architecture decision records](docs/adrs/README.md)
- [Contributing](CONTRIBUTING.md) and [security policy](SECURITY.md)

## License

[MIT](LICENSE)
