import { managedCount } from '../engine/fingerprint.ts';
import { renderMarkdown } from '../engine/render.ts';
import type { Plan } from '../engine/types.ts';
import type { Comment, GitHub } from './github.ts';

export const PLAN_MARKER = '<!-- zonekeeper:plan -->';
/** The identity of the workflow's own GITHUB_TOKEN: the only author apply trusts. */
export const BOT = 'github-actions[bot]';
/** GitHub's limit on a comment body. */
const LIMIT = 65_536;
const TRUNCATED = '_Plan truncated: the full plan is in the job summary._\n';
/** The marker the comment ends with; text from zone files comes before it. */
const FINGERPRINT = /<!-- zonekeeper:fingerprint=(zk\d+:[0-9a-f]{64}) -->\s*$/;
/** Longer record values are shortened; the job summary shows them in full. */
export const MAX_VALUE = 120;

const changes = (n: number) => `**${n} managed change${n === 1 ? '' : 's'}**`;

/**
 * The pull request comment: what merging writes, then each zone's plan,
 * then the fingerprint apply checks. The markers are always kept, even
 * when a long plan is cut to fit.
 */
export function renderComment(plans: Record<string, Plan>, fp: string, version: string, sha: string): string {
  const n = managedCount(plans);
  const head =
    `${PLAN_MARKER}\n## Zonekeeper plan\n\n` +
    (n > 0 ? `${changes(n)} will be applied when this pull request merges.\n` : 'No managed changes.\n') +
    '\n';
  const footer =
    `\n<sub>Fingerprint \`${fp}\` · zonekeeper ${version} · ${sha.slice(0, 7)}</sub>\n` +
    `<!-- zonekeeper:fingerprint=${fp} -->\n`;
  let section = Object.entries(plans)
    .map(([zone, plan]) => renderMarkdown(plan, zone, { maxValue: MAX_VALUE }).replace(/^#/gm, '###'))
    .join('\n')
    // keys, values and protected reasons come from the zone file: as HTML, a `<!--`
    // in one would hide the rest of the plan from the reviewer
    .replaceAll('<', '&lt;');
  if (head.length + section.length + footer.length > LIMIT) {
    const room = LIMIT - head.length - footer.length - TRUNCATED.length - 2;
    section = `${section.slice(0, section.lastIndexOf('\n', room))}\n\n${TRUNCATED}`;
  }
  return `${head}${section}${footer}`;
}

export function readFingerprint(body: string): string | undefined {
  return FINGERPRINT.exec(body)?.[1];
}

/** The newest comment with the plan marker that the workflow's own token wrote. */
export function findPlanComment(comments: readonly Comment[]): Comment | undefined {
  return comments
    .filter((c) => c.user.login === BOT && c.body.includes(PLAN_MARKER))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
}

/**
 * Update the pull request's plan comment, or post it. A comment written
 * by any other identity could never be trusted by apply, so posting as
 * one fails here, on the pull request, instead of on every merge.
 */
export async function upsertPlanComment(gh: GitHub, pr: number, body: string): Promise<Comment> {
  const existing = findPlanComment(await gh.listIssueComments(pr));
  const posted = existing ? await gh.updateIssueComment(existing.id, body) : await gh.createIssueComment(pr, body);
  if (posted.user.login !== BOT) {
    throw new Error(
      `the plan comment was posted as ${posted.user.login}, not ${BOT}: pass the workflow's own token (github.token) as github-token, or apply cannot trust it`,
    );
  }
  return posted;
}
