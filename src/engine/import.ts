import { isCloudflareOwned } from './diff.ts';
import { isServiceBinding, shortName, unquote } from './normalize.ts';
import { protectedReason } from './recognize.ts';
import { parseSvcParams } from './svcb.ts';
import type { DeclaredRecord, LiveRecord, RecordData, RecordType, ZoneFile } from './types.ts';
import { validateSchema } from './validate.ts';

export interface ImportResult {
  zone: ZoneFile;
  /** Records the zone file cannot describe, as `TYPE name`. Left untouched. */
  skipped: string[];
}

const SUPPORTED: ReadonlySet<string> = new Set<RecordType>([
  'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'SVCB', 'HTTPS', 'CAA', 'NS', 'DS',
]);
const PROXIABLE: ReadonlySet<RecordType> = new Set<RecordType>(['A', 'AAAA', 'CNAME']);

/** Cloudflare's `data`, with an SVCB or HTTPS `value` string turned into params. */
function declaredData(type: RecordType, data: RecordData): RecordData {
  if (!isServiceBinding(type)) return { ...data };
  const { value, ...rest } = data;
  return { ...rest, params: parseSvcParams(String(value)) };
}

/**
 * TXT content without Cloudflare's surrounding quotes when that loses
 * nothing. A value with quotes inside (several strings), or with spaces
 * at either end that the comparison would trim, stays as it is.
 */
function declaredContent(record: LiveRecord): string {
  if (record.type !== 'TXT') return record.content;
  const bare = unquote(record.content);
  return bare.includes('"') || bare !== bare.trim() ? record.content : bare;
}

function toDeclared(record: LiveRecord, zone: string): DeclaredRecord {
  const declared: DeclaredRecord = { name: shortName(record.name, zone), type: record.type, managed: false };
  if (record.data && Object.keys(record.data).length > 0) {
    declared.data = declaredData(record.type, record.data);
  } else {
    declared.content = declaredContent(record);
  }
  if (record.type === 'MX') declared.priority = record.priority;
  if (PROXIABLE.has(record.type)) declared.proxied = record.proxied === true;
  declared.ttl = record.ttl;
  const comment = (record.comment ?? '').trim();
  if (comment !== '') declared.comment = record.comment!;
  if (record.tags?.length) declared.tags = [...record.tags];
  declared.protected = protectedReason(record, zone);
  return declared;
}

/** The order a re-import reproduces: apex first, then name, type, content. */
function compare(a: DeclaredRecord, b: DeclaredRecord): number {
  const key = (r: DeclaredRecord) => [r.name === '@' ? '' : r.name, r.type, r.content ?? JSON.stringify(r.data)];
  const [x, y] = [key(a), key(b)];
  for (let i = 0; i < x.length; i += 1) {
    if (x[i]! < y[i]!) return -1;
    if (x[i]! > y[i]!) return 1;
  }
  return 0;
}

/**
 * The live zone as a zone file in which every record is protected, so
 * the first plan shows no changes and nothing is writable until it is
 * promoted. Cloudflare-owned records are left out; records the schema
 * cannot describe are left out and listed.
 */
export function importLive(
  zone: string,
  zoneId: string,
  credential: string,
  live: readonly LiveRecord[],
): ImportResult {
  const records: DeclaredRecord[] = [];
  const skipped: string[] = [];
  for (const record of live) {
    if (isCloudflareOwned(record)) continue;
    const label = `${record.type} ${shortName(record.name, zone)}`;
    if (!SUPPORTED.has(record.type)) {
      skipped.push(label);
      continue;
    }
    const declared = toDeclared(record, zone);
    if (validateSchema({ zone, credential, records: [declared] }).length > 0) {
      skipped.push(label);
      continue;
    }
    records.push(declared);
  }

  const mail = live.some((r) => r.type === 'MX' && r.content !== '.' && !isCloudflareOwned(r));
  return {
    zone: {
      zone,
      zoneId,
      credential,
      ...(mail ? { checks: { mail: 'present' as const } } : {}),
      records: records.sort(compare),
    },
    skipped: skipped.sort(),
  };
}

/** The record keys cf-dns zone files use; Zonekeeper's are a superset. */
const CF_DNS_KEYS = [
  'name', 'type', 'content', 'data', 'priority', 'proxied', 'ttl', 'comment', 'managed', 'protected', 'state',
] as const;

const isMapping = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A cf-dns `zone.yaml`, already parsed, as a zone file that keeps every
 * managed and protected choice. Offline. The result still goes through
 * the usual validation; this checks only enough shape to say clearly
 * that a file is not a cf-dns zone file.
 */
export function fromCfDns(data: unknown, zone: string, credential: string): ZoneFile {
  if (
    !isMapping(data) ||
    typeof data.zone !== 'string' ||
    !Array.isArray(data.records) ||
    !data.records.every(isMapping)
  ) {
    throw new Error('not a cf-dns zone file: expected zone and a list of records');
  }
  if (data.zone !== zone) throw new Error(`the cf-dns file is for zone ${data.zone}, not ${zone}`);

  const records = (data.records as Array<Record<string, unknown>>).map((source) => {
    const record: Record<string, unknown> = {};
    for (const key of CF_DNS_KEYS) if (source[key] !== undefined) record[key] = source[key];
    const declared = record as unknown as DeclaredRecord;
    if (isServiceBinding(declared.type) && isMapping(declared.data)) {
      declared.data = declaredData(declared.type, declared.data);
    }
    return declared;
  });

  return {
    zone,
    ...(typeof data.zoneId === 'string' ? { zoneId: data.zoneId } : {}),
    credential,
    // cf-dns required exactly one MX
    checks: { mail: 'present' },
    records,
  };
}
