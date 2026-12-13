import { readFileSync } from 'node:fs';
import { Ajv, type ErrorObject } from 'ajv';
import type { Diagnostic } from './diagnostics.ts';
import { unquote } from './normalize.ts';
import type { DeclaredRecord, ZoneFile } from './types.ts';
import type { LoadedZone, PathSegment } from './zone-file.ts';

/** A validation problem, with the path of what it is about. */
export interface Problem {
  path: PathSegment[];
  message: string;
}

// schema/ sits two levels above both src/engine/ and dist/engine/
const schema = JSON.parse(
  readFileSync(new URL('../../schema/zone.schema.json', import.meta.url), 'utf8'),
) as object;

const compiled = new Ajv({ allErrors: true, strict: false }).compile(schema);

function segments(pointer: string): PathSegment[] {
  if (pointer === '') return [];
  return pointer
    .slice(1)
    .split('/')
    .map((raw) => raw.replaceAll('~1', '/').replaceAll('~0', '~'))
    .map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
}

/** `records[2].data`, or `(root)` for the document itself. */
function dotted(path: readonly PathSegment[]): string {
  if (path.length === 0) return '(root)';
  return path
    .map((segment, index) =>
      typeof segment === 'number' ? `[${segment}]` : index === 0 ? segment : `.${segment}`,
    )
    .join('');
}

function schemaProblem(error: ErrorObject): Problem {
  const at = segments(error.instancePath);
  const extra = error.keyword === 'additionalProperties'
    ? (error.params as { additionalProperty: string }).additionalProperty
    : undefined;
  const message = extra === undefined
    ? `${dotted(at)}: ${error.message}`
    : `${dotted(at)}: ${error.message} ('${extra}')`;
  return { path: extra === undefined ? at : [...at, extra], message };
}

/**
 * Validate against the JSON Schema. Returns [] when valid. The `if`
 * keyword's own "must match then schema" errors are dropped: each sits
 * beside the specific error that explains it.
 */
export function validateSchema(data: unknown): Problem[] {
  if (compiled(data)) return [];
  // ajv sets `errors` whenever validation fails
  return (compiled.errors as ErrorObject[]).filter((error) => error.keyword !== 'if').map(schemaProblem);
}

function isSpf(record: DeclaredRecord): boolean {
  return record.type === 'TXT' && unquote(record.content ?? '').toLowerCase().startsWith('v=spf');
}

function isDmarc(record: DeclaredRecord): boolean {
  return record.type === 'TXT' && record.name.split('.')[0] === '_dmarc';
}

/**
 * Rules the JSON Schema cannot express, because they are about the zone
 * as a whole rather than one record in isolation.
 */
export function checkInvariants(zone: ZoneFile): Problem[] {
  const problems: Problem[] = [];
  const at = (index: number, message: string, ...rest: PathSegment[]) =>
    problems.push({ path: ['records', index, ...rest], message });
  const present = zone.records
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => record.state !== 'absent');

  const mx = present.filter(({ record }) => record.type === 'MX');
  if (mx.length !== 1) {
    problems.push({ path: ['records'], message: `expected exactly one MX record, found ${mx.length}` });
  }

  zone.records.forEach((record, index) => {
    // Matching is on the literal name and DNS is case-insensitive, so a
    // case variant of a protected name would form its own unprotected
    // group.
    if (record.name !== record.name.toLowerCase()) {
      at(
        index,
        `${record.type} ${record.name}: record names must be lowercase; a case variant of a protected name would not be protected`,
        'name',
      );
    }
  });

  for (const { record, index } of present) {
    const value = unquote(record.content ?? '');
    if (isSpf(record) && !value.startsWith('v=spf1')) {
      at(index, `${record.type} ${record.name}: SPF value must start with "v=spf1"`);
    }
    if (isDmarc(record) && !/(^|;)\s*p=/.test(value)) {
      at(index, `${record.type} ${record.name}: DMARC value must contain a "p=" tag`);
    }
    if (record.managed === false && (record.protected ?? '').trim() === '') {
      at(index, `${record.type} ${record.name}: protected reason must not be empty`);
    }
    // The schema cannot express these two: `content` and `data` are
    // alternatives for disjoint type families, and an empty `content`
    // would otherwise be written to Cloudflare verbatim.
    if (record.content !== undefined && record.data !== undefined) {
      at(index, `${record.type} ${record.name}: set either content or data, not both`);
    }
    if (record.data === undefined && (record.content ?? '').trim() === '') {
      at(index, `${record.type} ${record.name}: content must not be empty`);
    }
  }

  // At most one SPF and one DMARC record per name. Two SPF records at one
  // name is a permanent permerror; two DMARC records means neither is
  // honoured. Each repeat is reported at the record that repeats.
  const spfSeen = new Map<string, number>();
  const dmarcSeen = new Map<string, number>();
  for (const { record, index } of present) {
    for (const [isKind, seen, kind] of [
      [isSpf, spfSeen, 'SPF'],
      [isDmarc, dmarcSeen, 'DMARC'],
    ] as const) {
      if (!isKind(record)) continue;
      const count = (seen.get(record.name) ?? 0) + 1;
      seen.set(record.name, count);
      if (count > 1) at(index, `${record.name}: expected at most one ${kind} record, found ${count}`);
    }
  }

  const declared = new Map<string, number>();
  zone.records.forEach((record, index) => {
    const payload = record.content ?? JSON.stringify(record.data ?? {});
    const key = `${record.type}|${record.name}|${unquote(payload)}`;
    const count = (declared.get(key) ?? 0) + 1;
    declared.set(key, count);
    if (count > 1) at(index, `duplicate record declared ${count} times: ${key}`);
  });

  return problems;
}

/**
 * Schema errors first, then whole-zone invariants, each located in the
 * file. Empty when fully valid.
 */
export function validateZone(loaded: LoadedZone): Diagnostic[] {
  const schemaProblems = validateSchema(loaded.data);
  const problems =
    schemaProblems.length > 0 ? schemaProblems : checkInvariants(loaded.data as ZoneFile);
  return problems.map((problem) => ({
    file: loaded.file,
    ...loaded.locate(problem.path),
    message: problem.message,
  }));
}
