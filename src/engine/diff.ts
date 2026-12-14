import { canonicalDeclared, canonicalLive, changedFields, shortName } from './normalize.ts';
import type { DeclaredRecord, LiveRecord, Plan, PlanItem, ZoneFile } from './types.ts';

const groupKey = (type: string, name: string) => `${type}|${name}`;
const label = (type: string, name: string, zone: string) => `${type} ${shortName(name, zone)}`;

/**
 * Records Cloudflare owns, such as Workers custom domains: read-only in
 * the API. The marking field is not yet confirmed against a live
 * custom-domain record (#6), so both candidates count. On ordinary
 * records Cloudflare sends neither: `meta` is empty and `locked` absent
 * (checked against 40 live records on 2026-12-13). A record this misses
 * lands in the undeclared bucket, which is reported and never written.
 */
export function isCloudflareOwned(record: LiveRecord): boolean {
  return record.locked === true || record.meta?.read_only === true;
}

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
export function buildPlan(zone: ZoneFile, allLive: LiveRecord[]): Plan {
  const plan: Plan = { managed: [], protected: [], undeclared: [], cloudflareOwned: [], warnings: [] };

  // Cloudflare-owned records take no part in matching: they are listed
  // once as information, and a declaration aimed at one is skipped.
  const owned = new Set<string>();
  for (const record of allLive.filter(isCloudflareOwned)) {
    owned.add(groupKey(record.type, record.name));
    plan.cloudflareOwned!.push({
      action: 'noop',
      managed: false,
      key: label(record.type, record.name, zone.zone),
      live: record,
      reason: 'Cloudflare owns this record (read-only)',
    });
  }
  const live = allLive.filter((record) => !isCloudflareOwned(record));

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
    if (owned.has(key)) {
      const [type, name] = key.split('|') as [string, string];
      plan.warnings!.push(
        `${label(type, name, zone.zone)}: Cloudflare owns this record (read-only), so Zonekeeper ignores its declaration; remove it from the zone file`,
      );
      continue;
    }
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

  warnReplacements(plan, zone.zone);
  return plan;
}

/**
 * Wrap third-party text in one markdown code span that it cannot close:
 * the fence is one backtick longer than the longest run inside, padded
 * with a space when the value starts or ends with a backtick or is
 * empty (CommonMark strips one space from each side).
 */
function codeSpan(value: string): string {
  const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = value === '' || value.startsWith('`') || value.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

/**
 * A managed create beside an undeclared record in the same (type, name)
 * group usually means a value was edited without marking the old one
 * `state: absent`, which leaves both live. Matching never guesses the
 * pairing (it could overwrite a third party's record), so the plan
 * warns instead, once per group, naming every undeclared value in full.
 */
function warnReplacements(plan: Plan, zone: string): void {
  const creates = new Set<string>();
  for (const item of plan.managed) {
    if (item.action !== 'create') continue;
    const canonical = canonicalDeclared(item.declared!, zone);
    creates.add(groupKey(canonical.type, canonical.name));
  }

  const undeclared = new Map<string, LiveRecord[]>();
  for (const { live } of plan.undeclared) {
    const key = groupKey(live!.type, live!.name);
    if (creates.has(key)) undeclared.set(key, [...(undeclared.get(key) ?? []), live!]);
  }

  for (const records of undeclared.values()) {
    const [first] = records as [LiveRecord];
    const values = records.map((record) => codeSpan(record.content)).join(', ');
    const many = records.length > 1;
    plan.warnings!.push(
      `${label(first.type, first.name, zone)}: a new value is created beside undeclared ${values}. ` +
        `Did you mean to replace ${many ? 'them' : 'it'}? ` +
        `Declare the old value${many ? 's' : ''} with \`managed: true\` and \`state: absent\`.`,
    );
  }
}
