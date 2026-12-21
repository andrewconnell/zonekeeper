import { hasDrift, type DeclaredRecord, type LiveRecord, type Plan, type PlanItem, type RecordData } from './types.ts';

export interface RenderOptions {
  /** Shorten values longer than this. The CLI shows them in full. */
  maxValue?: number;
}

const ICON: Record<string, string> = {
  create: '➕',
  update: '✏️',
  delete: '➖',
  noop: '·',
};

/**
 * Wrap third-party text in one markdown code span that it cannot close:
 * the fence is one backtick longer than the longest run inside, padded
 * with a space when the value starts or ends with a backtick or is
 * empty (CommonMark strips one space from each side).
 */
export function codeSpan(value: string): string {
  const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = value === '' || value.startsWith('`') || value.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** The end of a long value is kept: a DKIM key or token differs there too. */
const TAIL = 20;

/**
 * One value as a code span. Line breaks show as `\n`, so a value cannot
 * leave its bullet. A value over `max` keeps its start and end, and says
 * how long it is.
 */
function show(raw: string, max: number | undefined): string {
  const value = raw
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    // bidi controls and zero-width characters would show a reviewer
    // something other than the bytes apply writes
    .replace(HIDDEN, (c) => `\\u${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);
  if (max === undefined || value.length <= max) return codeSpan(value);
  const head = Math.max(1, max - TAIL - 1);
  return `${codeSpan(`${value.slice(0, head)}…${value.slice(-TAIL)}`)} (${value.length} chars)`;
}

/** A `data` payload as sorted key=value pairs, each value as JSON. */
function dataText(data: RecordData): string {
  return Object.keys(data)
    .sort()
    .map((key) => {
      const value = data[key];
      // JSON, so a string holding `=` or a space cannot pass for another key
      return `${key}=${JSON.stringify(value)}`;
    })
    .join(' ');
}

const PROXIABLE = new Set(['A', 'AAAA', 'CNAME']);

/** Field name → display text, for the fields a record carries. */
function values(record: DeclaredRecord | LiveRecord): Map<string, string> {
  const out = new Map<string, string>();
  const data = record.data && Object.keys(record.data).length > 0 ? record.data : undefined;
  // a valid record carries content or data
  out.set('content', data ? dataText(data) : String(record.content));
  out.set('ttl', (record.ttl ?? 1) === 1 ? 'auto' : String(record.ttl));
  if (PROXIABLE.has(record.type) || record.proxied !== undefined) out.set('proxied', String(record.proxied ?? false));
  // apply sends a top-level priority on MX only
  if (record.type === 'MX') out.set('priority', String(record.priority));
  // A declaration manages comment and tags only when it names them; a
  // live record shows them when it has any.
  const declared = 'managed' in record;
  const comment = record.comment?.trim() ?? '';
  if (declared ? record.comment !== undefined : comment !== '') out.set('comment', comment);
  const tags = record.tags ?? [];
  if (declared ? record.tags !== undefined : tags.length > 0) out.set('tags', JSON.stringify([...tags].sort()));
  return out;
}

/** The values a change writes, removes or would change, one sub-bullet each. */
function details(item: PlanItem, max: number | undefined): string[] {
  if (item.action === 'update' && item.declared && item.live) {
    const from = values(item.live);
    const to = values(item.declared);
    const cell = (value: string | undefined) => (value === undefined ? '_none_' : show(value, max));
    return item.fields!.map((field) => `  - ${field}: ${cell(from.get(field))} → ${cell(to.get(field))}`);
  }
  const record = item.action === 'create' ? item.declared : item.live;
  if (!record) return [];
  return [...values(record)].map(([field, value]) => `  - ${field}: ${show(value, max)}`);
}

function line(item: PlanItem, willApply: boolean, max: number | undefined): string {
  const fields = item.fields?.length ? ` (${item.fields.join(', ')})` : '';
  const reason = item.reason ? ` — ${item.reason}` : '';
  // Protected and undeclared records are never written. Say so on the line
  // itself: a bullet lifted out of its section must not read as a pending write.
  const head = willApply
    ? `- ${ICON[item.action]} \`${item.action}\` **${item.key}**${fields}${reason}`
    : `- 🔒 **${item.key}** differs from the declaration (${item.action})${fields}${reason} — NOT APPLIED`;
  return [head, ...details(item, max)].join('\n');
}

/**
 * An undeclared record has no declaration to differ from, and its plan
 * action (delete) is one Zonekeeper never takes: say what it is instead.
 */
function undeclaredLine(item: PlanItem, max: number | undefined): string {
  return [`- 🔒 **${item.key}** is live but not in the zone file — left as it is, never deleted`, ...details(item, max)].join('\n');
}

const changed = (items: PlanItem[]) => items.filter((item) => item.action !== 'noop');

/** DNSSEC status, then warnings, under the title. */
function header(plan: Plan, zone: string): string[] {
  const parts = [`# DNS plan: ${zone}\n`];
  if (plan.dnssec !== undefined) parts.push(`DNSSEC: ${plan.dnssec}\n`);
  for (const warning of plan.warnings ?? []) parts.push(`> ⚠️ ${warning}\n`);
  return parts;
}

/** Listed once, as information: these are never drift and never written. */
function owned(plan: Plan): string[] {
  const items = plan.cloudflareOwned ?? [];
  if (items.length === 0) return [];
  return [
    '## Cloudflare-owned: information only\n',
    'Cloudflare manages these records (Workers custom domains, for example). They are read-only, never counted as drift, and never written.\n',
    items.map((item) => `- ℹ️ **${item.key}** — ${item.reason}`).join('\n'),
    '',
  ];
}

export function renderMarkdown(plan: Plan, zone: string, options: RenderOptions = {}): string {
  const max = options.maxValue;
  if (!hasDrift(plan)) {
    return [...header(plan, zone), 'No changes: the live zone matches the zone file.\n', ...owned(plan)].join('\n');
  }

  const parts: string[] = header(plan, zone);

  const managed = changed(plan.managed);
  parts.push('## Managed: will be applied\n');
  parts.push(managed.length ? managed.map((item) => line(item, true, max)).join('\n') : '_None._');
  parts.push('');

  const protectedItems = changed(plan.protected);
  if (protectedItems.length) {
    parts.push('## Protected: drift only, never written\n');
    parts.push(
      'These records are declared `managed: false`. Zonekeeper never writes them; change them by hand in Cloudflare.\n',
    );
    parts.push(protectedItems.map((item) => line(item, false, max)).join('\n'));
    parts.push('');
  }

  const undeclared = changed(plan.undeclared);
  if (undeclared.length) {
    parts.push('## Undeclared: present in the zone, absent from the zone file\n');
    parts.push(
      'These are never deleted. Either add them to the zone file or remove them by hand.\n',
    );
    parts.push(undeclared.map((item) => undeclaredLine(item, max)).join('\n'));
    parts.push('');
  }

  parts.push(...owned(plan));
  return parts.join('\n');
}

export function renderJson(plan: Plan): string {
  return JSON.stringify(plan, null, 2);
}
