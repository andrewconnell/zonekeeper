import { Document, type YAMLSeq } from 'yaml';
import type { DeclaredRecord, ZoneFile } from './types.ts';

/** Lets editors that read this comment validate the file against the schema. */
export const SCHEMA_COMMENT =
  'yaml-language-server: $schema=https://raw.githubusercontent.com/andrewconnell/zonekeeper/v1/schema/zone.schema.json';

const ZONE_KEYS = ['zone', 'zoneId', 'credential', 'checks', 'records'] as const;
const RECORD_KEYS = [
  'name',
  'type',
  'content',
  'data',
  'priority',
  'proxied',
  'ttl',
  'comment',
  'tags',
  'managed',
  'protected',
  'state',
] as const satisfies ReadonlyArray<keyof DeclaredRecord>;

/** A copy with only the given keys that are defined, in the given order. */
function ordered<T extends object>(value: T, keys: ReadonlyArray<keyof T>): Partial<T> {
  const out: Partial<T> = {};
  for (const key of keys) if (value[key] !== undefined) out[key] = value[key];
  return out;
}

/**
 * A zone file as YAML text: the schema comment, keys in a fixed order,
 * and a blank line between records. The yaml library picks the quoting,
 * so every value reads back exactly as written.
 */
export function writeZone(zone: ZoneFile): string {
  const doc = new Document({
    ...ordered(zone, ZONE_KEYS),
    records: zone.records.map((record) => ordered(record, RECORD_KEYS)),
  });
  doc.commentBefore = ` ${SCHEMA_COMMENT}`;
  // built from a plain array of plain objects: a sequence of maps
  const records = doc.get('records', true) as YAMLSeq<Document['contents']>;
  for (const item of records.items.slice(1)) item!.spaceBefore = true;
  return doc.toString({ lineWidth: 0 });
}
