<!-- Generated from schema/zone.schema.json by `npm run docs:zone-reference`. Do not edit by hand. -->

# Zone file reference

This file is generated from [`schema/zone.schema.json`](../schema/zone.schema.json) by `npm run docs:zone-reference`; do not edit it by hand.

Declarative state for one Cloudflare zone. Each record carries a managed flag: true means Zonekeeper applies it, false means Zonekeeper reports differences and never writes.

## Top-level properties

| Property | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `zone` | string | yes |  | The zone name, lowercase, such as example.com. Must match the zone file name without its .yaml extension. At least 1 character. |
| `zoneId` | string | no |  | Optional pin. With it, Zonekeeper reads the zone by ID and fails when its name differs from zone; without it, the zone is looked up by name. Matches `^[0-9a-f]{32}$`. |
| `credential` | string | yes |  | Names a token pair: ZONEKEEPER_<NAME>_READ and ZONEKEEPER_<NAME>_EDIT, with the name upper-cased and - turned into _. Matches `^[a-z][a-z0-9-]*$`. |
| `checks` | object | no |  | Optional zone-wide checks that validation runs. |
| `records` | array of [`record`](#record) | yes |  | The records Zonekeeper knows about in this zone. A live record not declared here is reported as undeclared and never deleted. At least 1 item. |

### `checks`

Optional zone-wide checks that validation runs.

| Property | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `mail` | string | no |  | present: at least one MX. none: only a null MX (0 .). Omitted: no MX check. One of `present` or `none`. |

## `record`

One declared DNS record.

| Property | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `name` | string | yes |  | Lowercase. @ for the zone apex, otherwise the name relative to the zone, such as www. At least 1 character. |
| `type` | string | yes |  | The DNS record type. One of `A`, `AAAA`, `CNAME`, `MX`, `TXT`, `SRV`, `SVCB`, `HTTPS`, `CAA`, `NS` or `DS`. |
| `content` | string | conditional |  | The value for A, AAAA, CNAME, TXT and NS records, and the mail server for MX. Required on those types and must not be empty. Set content or data, not both. |
| `data` | object | conditional |  | The structured value for SRV, SVCB, HTTPS, CAA and DS records, required on those types and sent to Cloudflare as the record's data. Key order does not matter. Set content or data, not both. At least 1 key. |
| `priority` | integer | conditional |  | Used only on MX, where it is required: the mail server preference. SRV, SVCB and HTTPS records keep their priority inside data. From 0 to 65535. |
| `proxied` | boolean | no | `false` | Valid only on A, AAAA and CNAME. Defaults to false. |
| `ttl` | integer | no | `1` | Seconds; 1 means auto. Defaults to 1. From 1 to 86400. |
| `comment` | string | no |  | Managed only when declared: omitted leaves the live comment alone; an empty string manages it as empty. |
| `tags` | array of string | no |  | Cloudflare record tags, name:value. Managed only when declared: omitted leaves the live tags alone; an empty list manages them as empty. Each item: matches `^[^:\s]+:.*$`. |
| `managed` | boolean | yes |  | true: Zonekeeper applies the record. false: the record is protected, and Zonekeeper reports differences and never writes it. |
| `protected` | string | conditional |  | Why the record is protected. Required, and not blank, when managed is false; not allowed when managed is true. At least 1 character. |
| `state` | string | no | `present` | absent asks apply to delete the live record; valid only on a managed record. Defaults to present. One of `present` or `absent`. |

### `data`

The structured value for SRV, SVCB, HTTPS, CAA and DS records, required on those types and sent to Cloudflare as the record's data. Key order does not matter. Set content or data, not both.

| Property | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `params` | any | no |  | Valid only on SVCB and HTTPS records; see svcParams. |
| Any other key | string \| number | no |  | A field of the record type's Cloudflare data, such as flags, tag and value for CAA. |

### Rules

Each rule applies on top of the table above.

1. When `managed` is `false`: `protected` is required.
1. When `managed` is `true`: `protected` must not be set.
1. When `type` is `MX`: `content` and `priority` are required.
1. When `type` is `SRV`, `SVCB`, `HTTPS`, `CAA` or `DS`: `data` is required.
1. When `type` is `A`, `AAAA`, `CNAME`, `TXT` or `NS`: `content` is required.
1. When `proxied` is set: `type` must be `A`, `AAAA` or `CNAME`.
1. When `managed` is `false`: `state` must not be `absent`.
1. When `type` is `SVCB` or `HTTPS`: `data.priority` and `data.target` are required; `data` takes no other keys. See [`data` when `type` is `SVCB` or `HTTPS`](#data-when-type-is-svcb-or-https). Otherwise: `data.params` must not be set.

### `data` when `type` is `SVCB` or `HTTPS`

| Property | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `priority` | integer | yes |  | 0 is AliasMode, which takes no params; 1 or more is ServiceMode. From 0 to 65535. |
| `target` | string | yes |  | The target name, such as www.example.com. At least 1 character. |
| `params` | [`svcParams`](#svcparams) | no |  | ServiceMode SvcParams; see svcParams. |

## `svcParams`

RFC 9460 SvcParams. Zonekeeper writes them to Cloudflare as data.value and compares them structurally: key order and quoting do not matter, list order does.

| Property | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `mandatory` | array of string | no |  | Keys a client must understand to use the record. At least 1 item. Each item: at least 1 character. |
| `alpn` | array of string | no |  | ALPN protocol IDs, in order of preference. At least 1 item. Each item: at least 1 character. |
| `no-default-alpn` | `true` | no |  | Takes no value: declare it as true. |
| `port` | integer | no |  | The port clients connect to. From 0 to 65535. |
| `ipv4hint` | array of string | no |  | IPv4 address hints. At least 1 item. Each item: matches `^[0-9]{1,3}(\.[0-9]{1,3}){3}$`. |
| `ech` | string | no |  | ECHConfigList, base64. Matches `^[A-Za-z0-9+/]+={0,2}$`. |
| `ipv6hint` | array of string | no |  | IPv6 address hints. At least 1 item. Each item: matches `^[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*$`. |
| Any key matching `^key(?:[7-9]\|[1-9][0-9]{1,3}\|[1-5][0-9]{4}\|6[0-4][0-9]{3}\|65[0-4][0-9]{2}\|655[0-2][0-9]\|6553[0-5])$` | string | no |  | An unregistered key, as its raw presentation value. |
