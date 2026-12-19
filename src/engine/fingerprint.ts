import { createHash } from 'node:crypto';
import { canonicalDeclared, canonicalLive } from './normalize.ts';
import type { Plan, PlanItem } from './types.ts';

/** Bumped whenever the canonical form below changes. */
export const FINGERPRINT_VERSION = 'zk1';

const pending = (plan: Plan): PlanItem[] => plan.managed.filter((item) => item.action !== 'noop');

/** Keys sorted, so the JSON form of an object never depends on insertion order. */
function sortedObject(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

type Entry = [
  zone: string,
  action: string,
  key: string,
  fields: string[],
  desired: unknown,
  liveId: string | null,
  current: unknown,
];

function entry(zone: string, item: PlanItem): Entry {
  // A create and an update always carry their declaration; an update and a
  // delete always carry the live record they touch. Its current value is
  // part of the hash, so a dashboard edit to a record the plan writes
  // blocks the apply even when the same fields still differ.
  const desired = item.action === 'delete' ? null : sortedObject(canonicalDeclared(item.declared!, zone));
  const live = item.action === 'create' ? undefined : item.live!;
  const current = live ? sortedObject(canonicalLive(live, zone)) : null;
  return [zone, item.action, item.key, [...(item.fields ?? [])].sort(), desired, live?.id ?? null, current];
}

/**
 * Sorted by zone, then key, then action, then the rest of the entry:
 * several items can share a key (an apex TXT group), so the whole entry
 * breaks the tie and input order never shows through.
 */
const sortKey = ([zone, action, key, ...rest]: Entry): string => JSON.stringify([zone, key, action, ...rest]);

/**
 * A hash of exactly what an apply would write: the managed actions of
 * every zone, with their desired values, and the id and current value of
 * each live record they touch. Protected, undeclared and Cloudflare-owned items are left out,
 * so a dashboard change to a record Zonekeeper does not manage never
 * blocks an apply.
 */
export function fingerprint(plans: Record<string, Plan>): string {
  const entries = Object.entries(plans)
    .flatMap(([zone, plan]) => pending(plan).map((item) => entry(zone, item)))
    .map((e) => [sortKey(e), e] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, e]) => e);
  const hash = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  return `${FINGERPRINT_VERSION}:${hash}`;
}

/** How many managed writes the plans hold, across every zone. */
export function managedCount(plans: Record<string, Plan>): number {
  return Object.values(plans).reduce((n, plan) => n + pending(plan).length, 0);
}
