import { readFileSync } from 'node:fs';
import { Ajv, type ErrorObject } from 'ajv';
import type { Diagnostic } from './diagnostics.ts';
import { canonicalDeclared, shortName, unquote } from './normalize.ts';
import type { DeclaredRecord, ZoneFile } from './types.ts';
import type { LoadedZone, PathSegment } from './zone-file.ts';

/** A validation problem, with the path of what it is about. */
export interface Problem {
  path: PathSegment[];
  /** Locate the key the path ends in, not its value. */
  atKey?: true;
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

// Errors from the schema's if/then rules arrive as "must NOT be valid"
// or as a bare enum failure on a legal value. Say what the rule means.
// Keyed on the path inside the record definition: ajv reports it from
// the record or from the root depending on how it compiles the $refs.
const RULES: Record<string, string> = {
  'allOf/1/then/not': 'a managed record must not carry a protected reason',
  'allOf/5/then/properties/type/enum': 'proxied is valid only on A, AAAA and CNAME records',
  'allOf/6/then/not': 'state: absent is valid only on a managed record',
  'allOf/7/else/properties/data/not': 'data.params is valid only on SVCB and HTTPS records',
};

function schemaProblem(error: ErrorObject): Problem {
  const at = segments(error.instancePath);
  const rule = RULES[error.schemaPath.replace(/^#\/(definitions\/record\/)?/, '')];
  if (rule !== undefined) {
    const record = at.slice(0, 2);
    return { path: record, message: `${dotted(record)}: ${rule}` };
  }
  const extra = error.keyword === 'additionalProperties'
    ? (error.params as { additionalProperty: string }).additionalProperty
    : undefined;
  const message = extra === undefined
    ? `${dotted(at)}: ${error.message}`
    : `${dotted(at)}: ${error.message} ('${extra}')`;
  return extra === undefined ? { path: at, message } : { path: [...at, extra], atKey: true, message };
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
  if (zone.zone !== zone.zone.toLowerCase()) {
    problems.push({ path: ['zone'], message: `zone ${zone.zone}: the zone name must be lowercase` });
  }
  const at = (index: number, message: string, ...rest: PathSegment[]) =>
    problems.push({ path: ['records', index, ...rest], message });
  const present = zone.records
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => record.state !== 'absent');

  const mail = zone.checks?.mail;
  const mx = present.filter(({ record }) => record.type === 'MX');
  if (mail === 'present' && mx.length === 0) {
    problems.push({ path: ['checks', 'mail'], message: 'checks.mail is present, but the zone declares no MX record' });
  }
  if (mail === 'none') {
    // RFC 7505: a null MX (priority 0, target ".") says the domain takes
    // no mail.
    for (const { record, index } of mx) {
      if (record.priority !== 0 || record.content?.trim() !== '.') {
        at(index, `MX ${record.name}: checks.mail is none, so the only MX allowed is a null MX (priority 0, content ".")`);
      }
    }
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
    // RFC 9460: an AliasMode record (priority 0) carries no SvcParams.
    if (record.data?.priority === 0 && record.data.params !== undefined) {
      problems.push({
        path: ['records', index, 'data', 'params'],
        atKey: true,
        message: `${record.type} ${record.name}: priority 0 (AliasMode) takes no params; remove them or use a priority of 1 or more`,
      });
    }
  }

  // At most one SPF and one DMARC record per name. Two SPF records at one
  // name is a permanent permerror; two DMARC records means neither is
  // honoured. Names are compared as the diff sees them ('@' and the zone
  // name are one name), and each repeat is reported where it repeats.
  const spfSeen = new Map<string, number>();
  const dmarcSeen = new Map<string, number>();
  for (const { record, index } of present) {
    for (const [isKind, seen, kind] of [
      [isSpf, spfSeen, 'SPF'],
      [isDmarc, dmarcSeen, 'DMARC'],
    ] as const) {
      if (!isKind(record)) continue;
      const name = shortName(canonicalDeclared(record, zone.zone).name, zone.zone);
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      if (count > 1) at(index, `${name}: expected at most one ${kind} record, found ${count}`);
    }
  }

  // Two declarations of one record, compared exactly as the diff matches
  // them: canonical name and payload, so '@' against the zone name or
  // reordered data keys are still one record. Left in, the first would
  // claim the live record, and a managed alias could delete or rewrite a
  // record another declaration protects.
  const declared = new Map<string, number>();
  zone.records.forEach((record, index) => {
    const canonical = canonicalDeclared(record, zone.zone);
    const key = `${record.type} ${shortName(canonical.name, zone.zone)} ${canonical.payload}`;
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
  return problems
    .map((problem) => ({
      file: loaded.file,
      ...loaded.locate(problem.path, { key: problem.atKey === true }),
      message: problem.message,
    }))
    .sort((a, b) => a.line - b.line || a.column - b.column);
}
