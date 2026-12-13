import { fqdn } from './normalize.ts';
import type { DeclaredRecord, DnsApi, Plan, PlanItem } from './types.ts';

export interface ApplyResult {
  created: number;
  updated: number;
  deleted: number;
}

const PROXIABLE = new Set(['A', 'AAAA', 'CNAME']);

/** Map a declared record onto a Cloudflare DNS API request body. */
export function toApiBody(record: DeclaredRecord, zone: string): object {
  const body: Record<string, unknown> = {
    name: fqdn(record.name, zone),
    type: record.type,
    ttl: record.ttl ?? 1,
    comment: record.comment ?? '',
  };
  if (record.tags) body.tags = record.tags;
  if (record.data) body.data = record.data;
  else body.content = record.content ?? '';
  if (record.type === 'MX') body.priority = record.priority ?? 0;
  if (PROXIABLE.has(record.type)) body.proxied = record.proxied ?? false;
  return body;
}

/**
 * Apply the managed bucket only.
 *
 * The protected and undeclared buckets are not read here at all — that is the
 * enforcement point for "CI never writes a protected record". Order is
 * create, then update, then delete, so a replacement record exists before its
 * predecessor is removed.
 */
export async function applyPlan(
  plan: Plan,
  api: DnsApi,
  zone: string,
): Promise<ApplyResult> {
  const result: ApplyResult = { created: 0, updated: 0, deleted: 0 };
  const of = (action: string): PlanItem[] =>
    plan.managed.filter((item) => item.action === action);

  for (const item of of('create')) {
    if (!item.declared) continue;
    await api.createRecord(toApiBody(item.declared, zone));
    result.created += 1;
  }

  for (const item of of('update')) {
    if (!item.declared || !item.live) continue;
    // PUT replaces the whole record. Until updates move to PATCH (#4), a
    // declaration without tags sends the live ones back so the update
    // does not clear tags the plan never mentioned.
    const body = toApiBody(item.declared, zone) as Record<string, unknown>;
    if (item.declared.tags === undefined && item.live.tags !== undefined) body.tags = item.live.tags;
    await api.updateRecord(item.live.id, body);
    result.updated += 1;
  }

  for (const item of of('delete')) {
    if (!item.live) continue;
    await api.deleteRecord(item.live.id);
    result.deleted += 1;
  }

  return result;
}
