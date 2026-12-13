import { applyPlan, type ApplyResult } from './apply.ts';
import { buildPlan } from './diff.ts';
import type { DnsApi, Plan, ZoneFile } from './types.ts';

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
  const plan = buildPlan(zone, await api.listRecords());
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
