import { hasDrift, type Plan, type PlanItem } from './types.ts';

const ICON: Record<string, string> = {
  create: '➕',
  update: '✏️',
  delete: '➖',
  noop: '·',
};

function line(item: PlanItem, willApply: boolean): string {
  const fields = item.fields?.length ? ` (${item.fields.join(', ')})` : '';
  const reason = item.reason ? ` — ${item.reason}` : '';
  if (willApply) {
    return `- ${ICON[item.action]} \`${item.action}\` **${item.key}**${fields}${reason}`;
  }
  // Protected and undeclared records are never written. Say so on the line
  // itself: a bullet lifted out of its section must not read as a pending write.
  return `- 🔒 **${item.key}** differs from the declaration (${item.action})${fields}${reason} — NOT APPLIED`;
}

const changed = (items: PlanItem[]) => items.filter((item) => item.action !== 'noop');

export function renderMarkdown(plan: Plan, zone: string): string {
  const title = `# DNS plan: ${zone}\n`;
  if (!hasDrift(plan)) return `${title}\nNo changes: the live zone matches the zone file.\n`;

  const parts: string[] = [title];

  const managed = changed(plan.managed);
  parts.push('## Managed: will be applied\n');
  parts.push(managed.length ? managed.map((item) => line(item, true)).join('\n') : '_None._');
  parts.push('');

  const protectedItems = changed(plan.protected);
  if (protectedItems.length) {
    parts.push('## Protected: drift only, never written\n');
    parts.push(
      'These records are declared `managed: false`. Zonekeeper never writes them; change them by hand in Cloudflare.\n',
    );
    parts.push(protectedItems.map((item) => line(item, false)).join('\n'));
    parts.push('');
  }

  const undeclared = changed(plan.undeclared);
  if (undeclared.length) {
    parts.push('## Undeclared: present in the zone, absent from the zone file\n');
    parts.push(
      'These are never deleted. Either add them to the zone file or remove them by hand.\n',
    );
    parts.push(undeclared.map((item) => line(item, false)).join('\n'));
    parts.push('');
  }

  return parts.join('\n');
}

export function renderJson(plan: Plan): string {
  return JSON.stringify(plan, null, 2);
}
