import { applyPlan, type ApplyResult } from './apply.ts';
import { buildPlan } from './diff.ts';
import { canonicalDeclared, shortName } from './normalize.ts';
import type { DnsApi, Plan, ZoneFile } from './types.ts';

/** `_agents`, or any name under it: DNS-AID discovery records. */
const isAgents = (name: string) => name === '_agents' || name.endsWith('._agents');

/**
 * Plan a zone, with its DNSSEC status. Warns when the zone publishes, or
 * is about to publish, DNS-AID `_agents` SVCB records without active
 * DNSSEC: scanners treat them as unvalidated. Enabling DNSSEC stays a
 * manual step.
 */
export async function planZone(zone: ZoneFile, api: DnsApi): Promise<Plan> {
  const live = await api.listRecords();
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
 * Plan, apply the managed bucket, then re-plan against the live zone.
 *
 * Any managed difference that survives the apply means a write the API
 * acknowledged did not take, so this throws rather than report success.
 * Protected and undeclared differences are expected to survive and are
 * not checked.
 */
export async function applyAndVerify(
  zone: ZoneFile,
  api: DnsApi,
): Promise<{ plan: Plan; result: ApplyResult }> {
  const plan = await planZone(zone, api);
  const result = await applyPlan(plan, api, zone.zone);

  const after = buildPlan(zone, await api.listRecords());
  const unresolved = after.managed.filter((item) => item.action !== 'noop');
  if (unresolved.length > 0) {
    throw new Error(
      `post-apply verification failed: ${unresolved.length} managed change(s) remain:\n` +
        unresolved.map((item) => `  - ${item.action} ${item.key}`).join('\n'),
    );
  }
  return { plan, result };
}
