import { Document, type YAMLSeq } from 'yaml';
import type { DeclaredRecord, ZoneFile } from './types.ts';

/**
 * Lets editors that read this comment validate the file against the
 * schema. The link names the floating major tag of the version that
 * writes the file (`v0` for 0.9.0), which every release moves, so it
 * resolves and keeps up with the release line the file was written for.
 */
export function schemaComment(version: string): string {
  const major = version.split('.')[0];
  return `yaml-language-server: $schema=https://raw.githubusercontent.com/andrewconnell/zonekeeper/v${major}/schema/zone.schema.json`;
}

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
 * A zone file as YAML text: the schema comment for `version`, keys in a fixed order,
 * and a blank line between records. The yaml library picks the quoting,
 * so every value reads back exactly as written.
 */
export function writeZone(zone: ZoneFile, version: string): string {
  const doc = new Document({
    ...ordered(zone, ZONE_KEYS),
    records: zone.records.map((record) => ordered(record, RECORD_KEYS)),
  });
  doc.commentBefore = ` ${schemaComment(version)}`;
  // built from a plain array of plain objects: a sequence of maps
  const records = doc.get('records', true) as YAMLSeq<Document['contents']>;
  for (const item of records.items.slice(1)) item!.spaceBefore = true;
  return doc.toString({ lineWidth: 0 });
}
