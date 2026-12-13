import { canonicalDeclared, canonicalLive, changedFields, shortName } from './normalize.ts';
import type { DeclaredRecord, LiveRecord, Plan, PlanItem, ZoneFile } from './types.ts';

const groupKey = (type: string, name: string) => `${type}|${name}`;
const label = (type: string, name: string, zone: string) => `${type} ${shortName(name, zone)}`;

function bucketFor(plan: Plan, record: DeclaredRecord): PlanItem[] {
  return record.managed ? plan.managed : plan.protected;
}

/**
 * Diff the declaration against the live zone.
 *
 * Matching is on (type, name). Where that pair is ambiguous — the apex TXT
 * records, `send` — the members are matched on normalised payload instead, so
 * a content edit inside an ambiguous group surfaces as a create plus an
 * undeclared leftover rather than a mis-paired update.
 *
 * Nothing in this function can produce a delete against a live record that is
 * not explicitly declared `state: absent` and `managed: true`. Undeclared live
 * records land in their own bucket, which apply() never acts on.
 */
export function buildPlan(zone: ZoneFile, live: LiveRecord[]): Plan {
  const plan: Plan = { managed: [], protected: [], undeclared: [] };

  const liveByGroup = new Map<string, LiveRecord[]>();
  for (const record of live) {
    const key = groupKey(record.type, record.name);
    liveByGroup.set(key, [...(liveByGroup.get(key) ?? []), record]);
  }

  const declaredByGroup = new Map<string, DeclaredRecord[]>();
  for (const record of zone.records) {
    const canonical = canonicalDeclared(record, zone.zone);
    const key = groupKey(canonical.type, canonical.name);
    declaredByGroup.set(key, [...(declaredByGroup.get(key) ?? []), record]);
  }

  const claimed = new Set<string>();

  for (const [key, declaredGroup] of declaredByGroup) {
    const liveGroup = liveByGroup.get(key) ?? [];
    const unambiguous = declaredGroup.length <= 1 && liveGroup.length <= 1;

    for (const declared of declaredGroup) {
      const canonical = canonicalDeclared(declared, zone.zone);
      const match = unambiguous
        ? liveGroup[0]
        : liveGroup.find(
            (candidate) =>
              !claimed.has(candidate.id) &&
              canonicalLive(candidate, zone.zone).payload === canonical.payload,
          );

      if (match) claimed.add(match.id);

      const item: PlanItem = {
        action: 'noop',
        managed: declared.managed,
        key: label(canonical.type, canonical.name, zone.zone),
        declared,
        live: match,
        reason: declared.managed ? undefined : declared.protected,
      };

      if (declared.state === 'absent') {
        item.action = match ? 'delete' : 'noop';
      } else if (!match) {
        item.action = 'create';
      } else {
        const fields = changedFields(canonical, canonicalLive(match, zone.zone));
        if (fields.length > 0) {
          item.action = 'update';
          item.fields = fields;
        }
      }

      bucketFor(plan, declared).push(item);
    }
  }

  for (const record of live) {
    if (claimed.has(record.id)) continue;
    plan.undeclared.push({
      action: 'delete',
      managed: false,
      key: label(record.type, record.name, zone.zone),
      live: record,
      reason: 'live record is not declared in the zone file',
    });
  }

  return plan;
}
