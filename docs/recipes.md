# Recipes

Each recipe is a change to a zone file in a pull request. The plan comment shows what the merge will do; check it before you merge. Every command takes `--zones <dir>` when the zone files are not in `zones/`.

- [Hand records over to Zonekeeper](#hand-records-over-to-zonekeeper)
- [Delete a record](#delete-a-record)
- [Replace an apex TXT value](#replace-an-apex-txt-value)
- [Work with mail records](#work-with-mail-records)
- [Publish DNS-AID records](#publish-dns-aid-records)
- [Add a second zone](#add-a-second-zone)
- [Add a second credential](#add-a-second-credential)
- [Roll back from a snapshot](#roll-back-from-a-snapshot)

## Hand records over to Zonekeeper

`import` and `init` write every record as protected. A protected record is never written. Promote a record to let Zonekeeper manage it.

1. Hand over every record still marked `imported, not yet reviewed`:

    ```bash
    zonekeeper promote example.com
    ```

1. Or hand over records by name and type, whatever their reason:

    ```bash
    zonekeeper promote example.com --name www --type CNAME
    ```

1. Commit the zone file in a pull request. The plan shows no change for a promoted record that matches the zone.

`promote` sets `managed: true` and removes the `protected` reason. It keeps the file's comments and layout. `--name` and `--type` select every protected record that matches them. To hand over one record of several with the same name and type, such as one apex TXT, edit its declaration by hand: set `managed: true` and remove its `protected:` line.

## Delete a record

Removing a declaration deletes nothing: the record becomes undeclared and stays in Cloudflare. To delete it, mark it absent.

1. Set `state: absent` on the record's managed declaration:

    ```yaml
    - name: old-landing
      type: CNAME
      content: landing.example.net
      managed: true
      state: absent
    ```

1. Open a pull request. The plan shows `delete` **CNAME old-landing**.
1. Merge. The apply deletes the record.
1. Optional: remove the declaration in a later pull request. A `state: absent` declaration with no live record plans as no change.

To delete a protected record, promote it first, or set `managed: true` and `state: absent` in the same change.

## Replace an apex TXT value

How a value change plans depends on how many records share the name and type.

| Records at `@` of type TXT | Edit the value in place | Result |
| --- | --- | --- |
| One live, one declared | yes | `update`, in place |
| Several | no | `create` for the new value, and the old value turns undeclared and stays live |

With several apex TXT records, Zonekeeper matches each declaration to a live record by its value. It never guesses which record an edited value replaces, because a wrong guess could overwrite another service's verification record. Declare the old value absent and the new value as a new record:

```yaml
- name: '@'
  type: TXT
  content: example-site-verification=OLDVALUE
  managed: true
  state: absent

- name: '@'
  type: TXT
  content: example-site-verification=NEWVALUE
  managed: true
```

The plan shows one `create` and one `delete`. When a plan shows a managed `create` beside an undeclared record of the same name and type, it also prints a warning naming the undeclared value: that usually means the `state: absent` line is missing.

## Work with mail records

`import` recognizes mail records and gives each a reason that says why it matters: MX, SPF, DMARC, DKIM, MTA-STS and TLS-RPT. A plain `promote` leaves them protected. Keep them protected until you plan to change them, so a mistake in another record's pull request cannot touch mail delivery.

- **Change one:** promote it by name and type, for example `zonekeeper promote example.com --name _dmarc --type TXT`, then change its value in the same pull request. For SPF, which shares the apex TXT name with other records, edit the declaration by hand as in [Hand records over to Zonekeeper](#hand-records-over-to-zonekeeper).
- **Guard against losing mail:** set `checks.mail: present` in the zone file. Validation then fails when the zone declares no MX record. For a domain that sends no mail, `checks.mail: none` allows only a null MX (`0 .`).
- **Rules that always apply:** an SPF value starts with `v=spf1`, a DMARC value has a `p=` tag, and each name has at most one SPF and one DMARC record.
- **MTA-STS:** declare the `_mta-sts` TXT record and the `mta-sts` host together. Change the `id=` in the TXT value with every policy change, or mail servers keep the cached policy. Zonekeeper warns when one is declared without the other, or when the TXT value is malformed. It does not read the policy file.

## Publish DNS-AID records

DNS-AID advertises agent endpoints with SVCB records under `_agents`. Declare them with `data`:

```yaml
- name: _index._agents
  type: SVCB
  data:
    priority: 1
    target: www.example.com.
    params:
      alpn: [h2, h3]
      port: 443
  managed: true
```

Zonekeeper compares SVCB parameters as structure, so key order and quoting do not cause a change. List order counts, because ALPN order is a preference.

Scanners treat `_agents` records as unvalidated when DNSSEC is off. The plan shows the zone's DNSSEC status and warns when the zone has `_agents` SVCB records without it. Enable DNSSEC in the Cloudflare dashboard: Zonekeeper never changes zone settings.

## Add a second zone

1. Run `init` for the new zone, with the zone's read token in the environment:

    ```bash
    export ZONEKEEPER_DEFAULT_READ=...
    zonekeeper init example.org
    ```

1. `init` writes `zones/example.org.yaml` with every record protected. It keeps the existing workflow, which already plans every file in `zones/`.
1. Make sure the credential's tokens cover the new zone. A Cloudflare custom token lists the zones it can reach. Edit both tokens to add the zone, or give the zone its own credential.
1. Commit the zone file in a pull request. The plan comment covers every zone.

## Add a second credential

Use a second credential when a zone sits in another Cloudflare account, or when you want separate tokens per zone.

1. Run `init` with the credential name:

    ```bash
    export ZONEKEEPER_SIDE_PROJECT_READ=...
    zonekeeper init example.net --credential side-project
    ```

1. `init` writes the zone file with `credential: side-project`, adds `ZONEKEEPER_SIDE_PROJECT_READ` and `ZONEKEEPER_SIDE_PROJECT_EDIT` to the matching jobs of the existing workflow, and prints the commands to create both secrets.
1. Store the edit secret in the `zonekeeper-apply` environment and the read secret as a repository secret, as `init` prints.

The credential name is upper-cased, and `-` becomes `_`, to make the environment variable name.

## Roll back from a snapshot

Every apply saves each zone as it was before the write. The snapshots are the `zonekeeper-snapshots-<run id>-<attempt>` artifact of the apply run, kept for 90 days.

1. Download the snapshot of the apply to undo:

    ```bash
    gh run download <run id> --name zonekeeper-snapshots-<run id>-1 --dir snapshots
    ```

1. Find the records the apply changed in `snapshots/example.com.json`. Each entry is a record as the Cloudflare API returns it, with `name`, `type`, `content` and the other fields.
1. Open a pull request that puts each record back:

    | The apply did | Put it back with |
    | --- | --- |
    | `update` | the snapshot's values in the declaration |
    | `create` | `state: absent` on the declaration |
    | `delete` | a new managed declaration with the snapshot's values |

1. Check the plan, then merge.

> [!IMPORTANT]
> `git revert` of the pull request is not a full rollback. Reverting a `create` removes the declaration, which leaves the record live and undeclared. Reverting a `delete` removes the `state: absent` line, which recreates nothing.

`zonekeeper snapshot example.com --out before.json` saves the same file locally, with the read token. Take one before a large change.
