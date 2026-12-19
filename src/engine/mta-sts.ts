import { fqdn, shortName, unquote } from './normalize.ts';
import type { DeclaredRecord, ZoneFile } from './types.ts';

const POLICY = '_mta-sts';
const HOST = 'mta-sts';
const HOST_TYPES = new Set(['A', 'AAAA', 'CNAME']);
const VERSION = 'v=STSv1';

/** The part of a name below `label`: '' at the apex, '.sub' below. */
function below(name: string, label: string): string | undefined {
  if (name === label) return '';
  return name.startsWith(`${label}.`) ? name.slice(label.length) : undefined;
}

/** A TXT value as resolvers read it: several quoted strings join with nothing between. */
function txtText(content: string): string {
  const value = content.trim();
  const parts = value.match(/"[^"]*"/g);
  if (parts && parts.length > 1 && value.replace(/"[^"]*"/g, '').trim() === '') {
    return parts.map((part) => part.slice(1, -1)).join('');
  }
  return unquote(value);
}

/**
 * RFC 8461 section 3.1: `v=STSv1`, then fields split by `;` with optional
 * spaces and an optional trailing `;`. `id` is 1 to 32 letters or
 * digits; any other field is `name=value`, the value holding no space,
 * `;` or `=`.
 */
function validPolicy(value: string): boolean {
  const rest = value.slice(VERSION.length).replace(/[ \t]*;[ \t]*$/, '');
  const [first, ...fields] = rest.split(/[ \t]*;[ \t]*/);
  if (first !== '' || fields.length === 0) return false;
  const valid = fields.every((field) =>
    field.startsWith('id=')
      ? /^id=[A-Za-z0-9]{1,32}$/.test(field)
      : /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}=[\x21-\x3a\x3c\x3e-\x7e]+$/.test(field),
  );
  return valid && fields.some((field) => field.startsWith('id='));
}

const push = <T>(map: Map<string, T[]>, key: string, value: T) => map.set(key, [...(map.get(key) ?? []), value]);

/**
 * Advice about a zone's MTA-STS records. None of it fails validation:
 * the policy file lives on a web server Zonekeeper never reads, so a
 * half-declared setup may be on its way, or served elsewhere.
 */
export function mtaStsWarnings(zone: ZoneFile): string[] {
  const policies = new Map<string, DeclaredRecord[]>();
  const hosts = new Map<string, DeclaredRecord[]>();
  const served = new Set<string>();
  for (const record of zone.records.filter((r) => r.state !== 'absent')) {
    const name = shortName(fqdn(record.name, zone.zone), zone.zone);
    // RFC 8461 section 8.2: a provider can host the policy through a CNAME
    const policy = record.type === 'TXT' || record.type === 'CNAME' ? below(name, POLICY) : undefined;
    if (policy !== undefined) push(policies, policy, record);
    const host = below(name, HOST);
    if (host !== undefined && HOST_TYPES.has(record.type)) push(hosts, host, record);
    // a wildcard at the same level, or a delegation, also answers for the host
    const wildcard = below(name, '*');
    if (host !== undefined && (HOST_TYPES.has(record.type) || record.type === 'NS')) served.add(host);
    if (wildcard !== undefined && HOST_TYPES.has(record.type)) served.add(wildcard);
  }

  const warnings: string[] = [];
  for (const [suffix, records] of policies) {
    const label = `${POLICY}${suffix}`;
    if (!served.has(suffix)) {
      const domain = fqdn(suffix === '' ? '@' : suffix.slice(1), zone.zone);
      warnings.push(
        `${records[0]!.type} ${label} announces an MTA-STS policy, but no ${HOST}${suffix} host (A, AAAA or CNAME) is declared to serve https://${HOST}.${domain}/.well-known/mta-sts.txt`,
      );
    }
    if (records.some((record) => record.type === 'CNAME')) continue;
    // mail servers ignore TXT records here that do not start with v=STSv1
    const candidates = records.map((record) => txtText(String(record.content))).filter((v) => v.startsWith(VERSION));
    if (candidates.length > 1) {
      warnings.push(
        `TXT ${label}: ${candidates.length} records start with "${VERSION}", so mail servers ignore them all; keep exactly one`,
      );
    } else if (candidates.length === 0 || !validPolicy(candidates[0]!)) {
      warnings.push(
        `TXT ${label}: expected "${VERSION}; id=<1 to 32 letters or digits>"; change the id with every policy change`,
      );
    }
  }
  for (const [suffix, [record]] of hosts) {
    if (!policies.has(suffix)) {
      warnings.push(
        `${record!.type} ${HOST}${suffix} serves an MTA-STS policy, but no TXT ${POLICY}${suffix} is declared to announce it`,
      );
    }
  }
  return warnings;
}
