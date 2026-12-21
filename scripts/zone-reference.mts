// Renders docs/zone-file-reference.md from schema/zone.schema.json.
//
//   node scripts/zone-reference.mts           write the reference
//   node scripts/zone-reference.mts --check   exit 1 when it is stale
//
// The renderer is a pure function of the parsed schema, so a test can
// compare the committed file with a fresh render. It knows the JSON
// Schema keywords the zone schema uses; a conditional rule it cannot put
// into words is printed as JSON rather than dropped.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
export const SCHEMA_PATH = join(ROOT, 'schema', 'zone.schema.json');
export const REFERENCE_PATH = join(ROOT, 'docs', 'zone-file-reference.md');
export const FIX_HINT =
  'docs/zone-file-reference.md is stale: run `npm run docs:zone-reference` and commit the result';

type Schema = { readonly [key: string]: unknown };

function isSchema(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schemaAt(value: unknown, key: string): Schema | undefined {
  if (!isSchema(value)) return undefined;
  const child = value[key];
  return isSchema(child) ? child : undefined;
}

function stringAt(value: Schema, key: string): string | undefined {
  const child = value[key];
  return typeof child === 'string' ? child : undefined;
}

function numberAt(value: Schema, key: string): number | undefined {
  const child = value[key];
  return typeof child === 'number' ? child : undefined;
}

function stringsAt(value: Schema, key: string): string[] {
  const child = value[key];
  return Array.isArray(child) ? child.filter((item): item is string => typeof item === 'string') : [];
}

function entries(value: Schema | undefined): Array<[string, Schema]> {
  if (value === undefined) return [];
  return Object.entries(value).filter((entry): entry is [string, Schema] => isSchema(entry[1]));
}

/** An inline code span that survives a backtick in its text. */
function code(text: string): string {
  return text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``;
}

function literal(value: unknown): string {
  return code(typeof value === 'string' ? value : JSON.stringify(value));
}

/** `a`, `a or b`, `a, b or c` */
function oxford(items: string[], last = 'or'): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;
}

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces to dashes. */
export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Pipes split a table cell and newlines end its row. */
function cell(text: string): string {
  return text.replace(/\r?\n/g, ' ').replaceAll('|', '\\|').trim();
}

function row(cells: string[]): string {
  return `| ${cells.map(cell).join(' | ')} |`;
}

function refName(ref: string): string {
  return ref.replace(/^#\/definitions\//, '');
}

function typeOf(property: Schema): string {
  const ref = stringAt(property, '$ref');
  if (ref !== undefined) return `[${code(refName(ref))}](#${slug(refName(ref))})`;
  if ('const' in property) return literal(property.const);
  const type = property.type;
  if (type === 'array') {
    const items = schemaAt(property, 'items');
    return items === undefined ? 'array' : `array of ${typeOf(items)}`;
  }
  if (typeof type === 'string') return type;
  const types = stringsAt(property, 'type');
  if (types.length > 0) return types.join(' | ');
  return 'any';
}

/** Validation keywords put into words, after the description. */
function constraints(property: Schema): string[] {
  const out: string[] = [];
  const values = property.enum;
  if (Array.isArray(values)) out.push(`One of ${oxford(values.map(literal))}.`);
  const minLength = numberAt(property, 'minLength');
  if (minLength !== undefined) out.push(`At least ${minLength} character${minLength === 1 ? '' : 's'}.`);
  const minimum = numberAt(property, 'minimum');
  const maximum = numberAt(property, 'maximum');
  if (minimum !== undefined && maximum !== undefined) out.push(`From ${minimum} to ${maximum}.`);
  else if (minimum !== undefined) out.push(`At least ${minimum}.`);
  else if (maximum !== undefined) out.push(`At most ${maximum}.`);
  const minItems = numberAt(property, 'minItems');
  if (minItems !== undefined) out.push(`At least ${minItems} item${minItems === 1 ? '' : 's'}.`);
  const minProperties = numberAt(property, 'minProperties');
  if (minProperties !== undefined) {
    out.push(`At least ${minProperties} ${minProperties === 1 ? 'key' : 'keys'}.`);
  }
  const pattern = stringAt(property, 'pattern');
  if (pattern !== undefined) out.push(`Matches ${code(pattern)}.`);
  const items = schemaAt(property, 'items');
  if (items !== undefined) {
    out.push(...constraints(items).map((text) => `Each item: ${text.charAt(0).toLowerCase()}${text.slice(1)}`));
  }
  return out;
}

function describe(property: Schema): string {
  const description = stringAt(property, 'description');
  return [...(description === undefined ? [] : [description]), ...constraints(property)].join(' ');
}

function heading(level: number, text: string): string {
  return `${'#'.repeat(level)} ${text}`;
}

interface Context {
  /** Properties some `then` or `else` makes required. */
  conditional: Set<string>;
}

function table(object: Schema, context: Context): string[] {
  const required = new Set(stringsAt(object, 'required'));
  const lines = [row(['Property', 'Type', 'Required', 'Default', 'Description']), '| --- | --- | --- | --- | --- |'];
  for (const [name, property] of entries(schemaAt(object, 'properties'))) {
    const need = required.has(name) ? 'yes' : context.conditional.has(name) ? 'conditional' : 'no';
    const fallback = 'default' in property ? literal(property.default) : '';
    lines.push(row([code(name), typeOf(property), need, fallback, describe(property)]));
  }
  for (const [pattern, property] of entries(schemaAt(object, 'patternProperties'))) {
    lines.push(row([`Any key matching ${code(pattern)}`, typeOf(property), 'no', '', describe(property)]));
  }
  const extra = schemaAt(object, 'additionalProperties');
  if (extra !== undefined) {
    lines.push(row(['Any other key', typeOf(extra), 'no', '', describe(extra)]));
  }
  return lines;
}

/** `When `type` is `MX``, from an `if` schema. */
function condition(test: Schema): string {
  const parts: string[] = [];
  const properties = schemaAt(test, 'properties');
  for (const [name, property] of entries(properties)) {
    if ('const' in property) parts.push(`${code(name)} is ${literal(property.const)}`);
    else if (Array.isArray(property.enum)) parts.push(`${code(name)} is ${oxford(property.enum.map(literal))}`);
    else parts.push(`${code(name)} matches ${literal(property)}`);
  }
  for (const name of stringsAt(test, 'required')) {
    if (properties === undefined || !(name in properties)) parts.push(`${code(name)} is set`);
  }
  const known = new Set(['properties', 'required']);
  for (const key of Object.keys(test).filter((key) => !known.has(key))) {
    parts.push(`${code(key)} matches ${literal(test[key])}`);
  }
  return `When ${oxford(parts, 'and')}`;
}

const DESCRIBED_ELSEWHERE = new Set([
  'type',
  'description',
  'minimum',
  'maximum',
  'minLength',
  'minItems',
  'minProperties',
  'pattern',
  'items',
  '$ref',
]);

/** What a `then` or `else` schema demands, one clause per demand. */
function outcome(result: Schema, path: string): string[] {
  const clauses: string[] = [];
  const handled = new Set(['required', 'not', 'properties', 'additionalProperties']);
  const required = stringsAt(result, 'required').map((name) => code(path + name));
  if (required.length === 1) clauses.push(`${required[0]} is required`);
  if (required.length > 1) clauses.push(`${oxford(required, 'and')} are required`);

  const not = schemaAt(result, 'not');
  if (not !== undefined) {
    const notProperties = schemaAt(not, 'properties');
    const notRequired = stringsAt(not, 'required');
    const onlyRequired = Object.keys(not).every((key) => key === 'required');
    if (onlyRequired && notRequired.length > 0) {
      clauses.push(`${oxford(notRequired.map((name) => code(path + name)))} must not be set`);
    } else if (
      notProperties !== undefined &&
      Object.keys(not).every((key) => key === 'properties' || key === 'required') &&
      entries(notProperties).every(([, property]) => 'const' in property)
    ) {
      for (const [name, property] of entries(notProperties)) {
        clauses.push(`${code(path + name)} must not be ${literal(property.const)}`);
      }
    } else {
      clauses.push(`${path === '' ? 'it' : code(path.slice(0, -1))} must not match ${literal(not)}`);
    }
  }

  for (const [name, property] of entries(schemaAt(result, 'properties'))) {
    if ('const' in property) clauses.push(`${code(path + name)} must be ${literal(property.const)}`);
    else if (Array.isArray(property.enum)) {
      clauses.push(`${code(path + name)} must be ${oxford(property.enum.map(literal))}`);
    } else clauses.push(...outcome(property, `${path}${name}.`));
  }

  if (result.additionalProperties === false && path !== '') {
    clauses.push(`${code(path.slice(0, -1))} takes no other keys`);
  }
  for (const key of Object.keys(result)) {
    // Below the top level these keywords describe a property that the
    // branch's own table already shows.
    if (handled.has(key) || (path !== '' && DESCRIBED_ELSEWHERE.has(key))) continue;
    const subject = path === '' ? 'it' : code(path.slice(0, -1));
    clauses.push(`${subject} must match ${code(JSON.stringify({ [key]: result[key] }))}`);
  }
  return clauses;
}

interface Rule {
  text: string;
  /** Tables for objects a branch reshapes, such as SVCB `data`. */
  tables: Array<{ title: string; object: Schema }>;
}

function sentence(clauses: string[]): string {
  return clauses.join('; ');
}

function rule(entry: Schema): Rule {
  const test = schemaAt(entry, 'if');
  const then = schemaAt(entry, 'then');
  const otherwise = schemaAt(entry, 'else');
  if (test === undefined) return { text: `Must match ${code(JSON.stringify(entry))}.`, tables: [] };
  const when = condition(test);
  const tables: Rule['tables'] = [];
  for (const [name, property] of entries(schemaAt(then, 'properties'))) {
    if (schemaAt(property, 'properties') !== undefined) {
      tables.push({ title: `${code(name)} ${when.charAt(0).toLowerCase()}${when.slice(1)}`, object: property });
    }
  }
  const parts = [`${when}: ${sentence(then === undefined ? [] : outcome(then, ''))}.`];
  for (const table of tables) parts.push(`See [${table.title}](#${slug(table.title)}).`);
  if (otherwise !== undefined) parts.push(`Otherwise: ${sentence(outcome(otherwise, ''))}.`);
  return { text: parts.join(' '), tables };
}

function conditionalRequired(object: Schema): Set<string> {
  const names = new Set<string>();
  const rules = object.allOf;
  if (!Array.isArray(rules)) return names;
  for (const entry of rules) {
    for (const branch of ['then', 'else']) {
      for (const name of stringsAt(schemaAt(entry, branch) ?? {}, 'required')) names.add(name);
    }
  }
  return names;
}

/** A table for the object, then its nested objects and rules, one level down. */
function section(title: string, object: Schema, level: number, path: string): string[] {
  const context: Context = { conditional: conditionalRequired(object) };
  const lines = [heading(level, title), ''];
  const description = stringAt(object, 'description');
  if (description !== undefined) lines.push(description, '');
  lines.push(...table(object, context), '');

  for (const [name, property] of entries(schemaAt(object, 'properties'))) {
    if (schemaAt(property, 'properties') !== undefined) {
      lines.push(...section(code(path + name), property, level + 1, `${path}${name}.`));
    }
  }

  const rules = Array.isArray(object.allOf) ? object.allOf.filter(isSchema).map(rule) : [];
  if (rules.length > 0) {
    lines.push(heading(level + 1, 'Rules'), '');
    lines.push('Each rule applies on top of the table above.', '');
    for (const { text } of rules) lines.push(`1. ${text}`);
    lines.push('');
    for (const { tables } of rules) {
      for (const { title: tableTitle, object: nested } of tables) {
        lines.push(heading(level + 1, tableTitle), '', ...table(nested, { conditional: new Set() }), '');
      }
    }
  }
  return lines;
}

/** The whole reference document, ending in exactly one newline. */
export function renderZoneReference(schema: unknown): string {
  if (!isSchema(schema)) throw new Error('the zone schema must be a JSON object');
  const lines = [
    '<!-- Generated from schema/zone.schema.json by `npm run docs:zone-reference`. Do not edit by hand. -->',
    '',
    '# Zone file reference',
    '',
    'This file is generated from [`schema/zone.schema.json`](../schema/zone.schema.json) by `npm run docs:zone-reference`; do not edit it by hand.',
    '',
  ];
  const description = stringAt(schema, 'description');
  if (description !== undefined) lines.push(description, '');
  lines.push(...section('Top-level properties', { ...schema, description: undefined }, 2, ''));
  for (const [name, definition] of entries(schemaAt(schema, 'definitions'))) {
    lines.push(...section(code(name), definition, 2, ''));
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

function main(): void {
  const rendered = renderZoneReference(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as unknown);
  if (process.argv.includes('--check')) {
    let committed = '';
    try {
      committed = readFileSync(REFERENCE_PATH, 'utf8');
    } catch {
      // a missing file is stale too
    }
    if (committed !== rendered) {
      console.error(FIX_HINT);
      process.exit(1);
    }
    console.log('docs/zone-file-reference.md is up to date');
    return;
  }
  writeFileSync(REFERENCE_PATH, rendered);
  console.log('wrote docs/zone-file-reference.md');
}

if (import.meta.main) main();
