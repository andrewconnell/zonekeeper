import { canonicalSvcParams, parseSvcParams, type SvcParams } from './svcb.ts';
import type { DeclaredRecord, LiveRecord, RecordData, RecordType } from './types.ts';

export interface Canonical {
  name: string;
  type: RecordType;
  /** Content or deterministically-serialised data, quote-normalised. */
  payload: string;
  proxied: boolean;
  ttl: number;
  /** Trimmed comment; undefined for a declaration that has none. */
  comment?: string;
  /** Key-sorted tags as JSON; undefined for a declaration that has none. */
  tags?: string;
  priority?: number;
  /**
   * True when this record's payload came from a `data` object. Cloudflare
   * mirrors `data.priority` into a top-level `priority` on SRV records, so for
   * data-typed records the top-level field is derived, not independent.
   */
  hasData: boolean;
}

/** '@' -> zone apex; 'www' -> 'www.zone'; already-qualified names pass through. */
export function fqdn(name: string, zone: string): string {
  if (name === '@' || name === zone) return zone;
  if (name.endsWith(`.${zone}`)) return name;
  return `${name}.${zone}`;
}

/** Inverse of fqdn: zone apex -> '@'. */
export function shortName(name: string, zone: string): string {
  if (name === zone) return '@';
  if (name.endsWith(`.${zone}`)) return name.slice(0, -(zone.length + 1));
  return name;
}

/** Strip exactly one surrounding pair of double quotes. */
export function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Key-sorted JSON so key order in YAML never shows up as a difference. */
function serialiseData(data: RecordData): string {
  const sorted = Object.keys(data)
    .sort()
    .map((key) => [key, data[key]] as const);
  return JSON.stringify(sorted);
}

function sortedTags(tags: readonly string[]): string {
  return JSON.stringify([...tags].sort());
}

/** SVCB and HTTPS carry RFC 9460 SvcParams in `data`. */
export function isServiceBinding(type: RecordType): boolean {
  return type === 'SVCB' || type === 'HTTPS';
}

/**
 * Declared SVCB/HTTPS data holds `params`; live data holds Cloudflare's
 * `value` string. Both reduce to the same canonical params, so the diff
 * compares structure, not formatting.
 */
function serviceBindingData(data: RecordData): RecordData {
  const { params, value, ...rest } = data;
  const parsed =
    typeof params === 'object'
      ? params
      : typeof value === 'string'
        ? parseSvcParams(value)
        : ({} satisfies SvcParams);
  return { ...rest, params: canonicalSvcParams(parsed) };
}

function payloadOf(type: RecordType, content: string | undefined, data: RecordData | undefined): string {
  if (data && Object.keys(data).length > 0) {
    return serialiseData(isServiceBinding(type) ? serviceBindingData(data) : data);
  }
  return unquote(content ?? '');
}

export function canonicalDeclared(record: DeclaredRecord, zone: string): Canonical {
  return {
    name: fqdn(record.name, zone),
    type: record.type,
    payload: payloadOf(record.type, record.content, record.data),
    proxied: record.proxied ?? false,
    ttl: record.ttl ?? 1,
    comment: record.comment?.trim(),
    tags: record.tags === undefined ? undefined : sortedTags(record.tags),
    priority: record.priority,
    hasData: Boolean(record.data && Object.keys(record.data).length > 0),
  };
}

export function canonicalLive(record: LiveRecord, zone: string): Canonical {
  return {
    name: fqdn(record.name, zone),
    type: record.type,
    payload: payloadOf(record.type, record.content, record.data),
    proxied: record.proxied ?? false,
    ttl: record.ttl ?? 1,
    comment: (record.comment ?? '').trim(),
    tags: record.tags?.length ? sortedTags(record.tags) : undefined,
    priority: record.priority,
    hasData: Boolean(record.data && Object.keys(record.data).length > 0),
  };
}

/** Field names that differ between two canonical forms. */
export function changedFields(declared: Canonical, live: Canonical): string[] {
  const fields: string[] = [];
  if (declared.payload !== live.payload) fields.push('content');
  if (declared.proxied !== live.proxied) fields.push('proxied');
  if (declared.ttl !== live.ttl) fields.push('ttl');
  // Comment and tags are compared only when declared: omitted means
  // Zonekeeper does not manage them. A live record without tags has none.
  if (declared.comment !== undefined && declared.comment !== live.comment) fields.push('comment');
  if (declared.tags !== undefined && declared.tags !== (live.tags ?? '[]')) fields.push('tags');
  // Only compare top-level `priority` for records that carry no `data`. SRV and
  // SVCB keep priority INSIDE data (already compared via payload), and Cloudflare
  // mirrors it back out to a top-level field that toApiBody never sends — so
  // comparing it here reports a difference no apply can ever resolve.
  const dataTyped = declared.hasData || live.hasData;
  if (!dataTyped && (declared.priority ?? null) !== (live.priority ?? null)) {
    fields.push('priority');
  }
  return fields;
}
