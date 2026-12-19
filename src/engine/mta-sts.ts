import { fqdn, shortName, unquote } from './normalize.ts';
import type { DeclaredRecord, ZoneFile } from './types.ts';

const POLICY = '_mta-sts';
const HOST = 'mta-sts';
const HOST_TYPES = new Set(['A', 'AAAA', 'CNAME']);

/** The part of a name below its MTA-STS label: '' at the apex, '.sub' below. */
function below(name: string, label: string): string | undefined {
  if (name === label) return '';
  return name.startsWith(`${label}.`) ? name.slice(label.length) : undefined;
}

/**
 * RFC 8461: `v=STSv1` first, then an `id` of 1 to 32 letters or digits.
 * Fields are separated by `;` with optional spaces.
 */
function validPolicy(value: string): boolean {
  const fields = value.split(';').map((field) => field.trim());
  return fields[0] === 'v=STSv1' && fields.some((field) => /^id=[A-Za-z0-9]{1,32}$/.test(field));
}

/**
 * Advice about a zone's MTA-STS records. None of it fails validation:
 * the policy file lives on a web server Zonekeeper never reads, so a
 * half-declared setup may be on its way, or served elsewhere.
 */
export function mtaStsWarnings(zone: ZoneFile): string[] {
  const named = zone.records
    .filter((record) => record.state !== 'absent')
    .map((record) => ({ record, name: shortName(fqdn(record.name, zone.zone), zone.zone) }));
  const policies = new Map<string, DeclaredRecord>();
  const hosts = new Map<string, DeclaredRecord>();
  for (const { record, name } of named) {
    const policy = record.type === 'TXT' ? below(name, POLICY) : undefined;
    if (policy !== undefined) policies.set(policy, record);
    const host = HOST_TYPES.has(record.type) ? below(name, HOST) : undefined;
    if (host !== undefined) hosts.set(host, record);
  }

  const warnings: string[] = [];
  for (const [suffix, record] of policies) {
    const label = `${POLICY}${suffix}`;
    if (!hosts.has(suffix)) {
      const domain = fqdn(suffix === '' ? '@' : suffix.slice(1), zone.zone);
      warnings.push(
        `TXT ${label} announces an MTA-STS policy, but no ${HOST}${suffix} host (A, AAAA or CNAME) is declared to serve https://${HOST}.${domain}/.well-known/mta-sts.txt`,
      );
    }
    // a valid TXT declaration always carries content
    if (!validPolicy(unquote(String(record.content)))) {
      warnings.push(
        `TXT ${label}: expected "v=STSv1; id=<1 to 32 letters or digits>"; change the id with every policy change`,
      );
    }
  }
  for (const [suffix, record] of hosts) {
    if (!policies.has(suffix)) {
      warnings.push(
        `${record.type} ${HOST}${suffix} serves an MTA-STS policy, but no TXT ${POLICY}${suffix} is declared to announce it`,
      );
    }
  }
  return warnings;
}
