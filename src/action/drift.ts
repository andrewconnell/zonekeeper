import { renderMarkdown } from '../engine/render.ts';
import { hasDrift, type Plan } from '../engine/types.ts';
import { BOT, escapeHtml, MAX_VALUE } from './comment.ts';
import type { GitHub, Issue } from './github.ts';

export interface DriftReport {
  opened: string[];
  updated: string[];
  closed: string[];
}

const marker = (zone: string) => `<!-- zonekeeper:drift zone=${zone} -->`;

/**
 * One open issue per drifting zone, found by its marker among the issues
 * the workflow's own token opened: created or updated with the current
 * plan while the zone drifts, closed once it is clean. Undeclared records
 * count as drift, so a zone keeps its issue until they are declared.
 */
export async function reportDrift(gh: GitHub, plans: Record<string, Plan>): Promise<DriftReport> {
  const report: DriftReport = { opened: [], updated: [], closed: [] };
  const open = (await gh.listOpenIssues()).filter((issue) => issue.user.login === BOT);
  const find = (zone: string): Issue | undefined => open.find((issue) => issue.body?.includes(marker(zone)));

  for (const [zone, plan] of Object.entries(plans)) {
    const issue = find(zone);
    if (hasDrift(plan)) {
      const body = `${marker(zone)}\n${escapeHtml(renderMarkdown(plan, zone, { maxValue: MAX_VALUE }))}`;
      if (issue) {
        await gh.updateIssue(issue.number, body);
        report.updated.push(zone);
      } else {
        await gh.createIssue(`Zonekeeper: drift in ${zone}`, body);
        report.opened.push(zone);
      }
    } else if (issue) {
      await gh.closeIssue(issue.number, `No drift: ${zone} matches its zone file again.`);
      report.closed.push(zone);
    }
  }
  return report;
}
