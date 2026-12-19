import { applyPlan, type ApplyResult } from './apply.ts';
import { buildPlan } from './diff.ts';
import { canonicalDeclared, shortName } from './normalize.ts';
import type { DnsApi, LiveRecord, Plan, ZoneFile } from './types.ts';

/** `_agents`, or any name under it: DNS-AID discovery records. */
const isAgents = (name: string) => name === '_agents' || name.endsWith('._agents');

/**
 * Plan a zone, with its DNSSEC status. Warns when the zone publishes, or
 * is about to publish, DNS-AID `_agents` SVCB records without active
 * DNSSEC: scanners treat them as unvalidated. Enabling DNSSEC stays a
 * manual step.
 *
 * `live`, when given, is the zone's records already read (an apply's
 * snapshot), so the plan describes exactly what was saved.
 */
export async function planZone(zone: ZoneFile, api: DnsApi, live?: LiveRecord[]): Promise<Plan> {
  live ??= await api.listRecords();
  const plan = buildPlan(zone, live);
  plan.dnssec = await api.dnssecStatus();
  const names = [
    ...live.filter((record) => record.type === 'SVCB').map((record) => record.name),
    ...zone.records
      .filter((record) => record.type === 'SVCB' && record.state !== 'absent')
      .map((record) => canonicalDeclared(record, zone.zone).name),
  ];
  if (plan.dnssec !== 'active' && names.some((name) => isAgents(shortName(name, zone.zone)))) {
    plan.warnings!.push(
      `DNSSEC is ${plan.dnssec}, so DNS-AID scanners treat the _agents SVCB records as unvalidated: enable DNSSEC for this zone in Cloudflare (Zonekeeper never changes it)`,
    );
  }
  return plan;
}

/**
 * Apply exactly `plan`'s managed bucket, then re-plan against the live
 * zone. The caller planned (and, in CI, compared the fingerprint) first,
 * so what is written is what was checked, never a fresh plan.
 *
 * Any managed difference that survives the apply means a write the API
 * acknowledged did not take, or the zone file changed after the plan, so
 * this throws rather than report success. Protected and undeclared
 * differences are expected to survive and are not checked.
 */
export async function applyPlanned(zone: ZoneFile, plan: Plan, api: DnsApi): Promise<ApplyResult> {
  const result = await applyPlan(plan, api, zone.zone);

  const after = buildPlan(zone, await api.listRecords());
  const unresolved = after.managed.filter((item) => item.action !== 'noop');
  if (unresolved.length > 0) {
    throw new Error(
      `post-apply verification failed: ${unresolved.length} managed change(s) remain:\n` +
        unresolved.map((item) => `  - ${item.action} ${item.key}`).join('\n'),
    );
  }
  return result;
}
