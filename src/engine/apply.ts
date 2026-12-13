import { fqdn, isServiceBinding } from './normalize.ts';
import { renderSvcParams, type SvcParams } from './svcb.ts';
import type { DeclaredRecord, DnsApi, Plan, PlanItem } from './types.ts';

export interface ApplyResult {
  created: number;
  updated: number;
  deleted: number;
}

const PROXIABLE = new Set(['A', 'AAAA', 'CNAME']);

/**
 * Map a declared record onto a Cloudflare DNS API request body: the
 * record's identity and its declared fields. `comment` and `tags` are
 * sent only when declared, so an update (a PATCH) leaves undeclared ones
 * as they are. `ttl` and `proxied` always carry their defaults, because
 * they change how the record is served.
 */
export function toApiBody(record: DeclaredRecord, zone: string): object {
  const body: Record<string, unknown> = {
    name: fqdn(record.name, zone),
    type: record.type,
    ttl: record.ttl ?? 1,
  };
  if (record.comment !== undefined) body.comment = record.comment;
  if (record.tags) body.tags = record.tags;
  if (record.data && isServiceBinding(record.type)) {
    const { params, ...rest } = record.data;
    body.data = { ...rest, value: renderSvcParams((params ?? {}) as SvcParams) };
  } else if (record.data) body.data = record.data;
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
    await api.updateRecord(item.live.id, toApiBody(item.declared, zone));
    result.updated += 1;
  }

  for (const item of of('delete')) {
    if (!item.live) continue;
    await api.deleteRecord(item.live.id);
    result.deleted += 1;
  }

  return result;
}
