import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { connectZone, type CloudflareDns } from '../engine/cloudflare.ts';
import { readToken, type TokenMode } from '../engine/credentials.ts';
import { githubAnnotation } from '../engine/diagnostics.ts';
import { fingerprint, managedCount } from '../engine/fingerprint.ts';
import { applyPlanned, planZone } from '../engine/reconcile.ts';
import { renderMarkdown } from '../engine/render.ts';
import type { Plan } from '../engine/types.ts';
import { loadZones, type ZoneEntry } from '../engine/zones.ts';
import { BOT, findPlanComment, readFingerprint, renderComment, upsertPlanComment } from './comment.ts';
import { reportDrift } from './drift.ts';
import { GitHub } from './github.ts';
import { actionsRuntime, input, type Runtime } from './runtime.ts';
import { actionVersion } from './version.ts';

const COMMANDS = ['validate', 'plan', 'apply', 'drift'] as const;
type Command = (typeof COMMANDS)[number];
const MAIN = 'refs/heads/main';

interface Planned {
  entry: ZoneEntry;
  api: CloudflareDns;
  plan: Plan;
}

const files = (n: number) => `${n} zone file${n === 1 ? '' : 's'}`;
const planOf = (planned: Planned[]) => Object.fromEntries(planned.map(({ entry, plan }) => [entry.zone.zone, plan]));

/** Every zone's plan and the fingerprint, for the job summary. */
function plansMarkdown(plans: Record<string, Plan>, fp: string): string {
  const zones = Object.entries(plans).map(([zone, plan]) => renderMarkdown(plan, zone));
  return `${zones.join('\n')}\nFingerprint: \`${fp}\`\n`;
}

/** Tokens for every zone, or the names of the variables that are missing. */
function tokensFor(zones: ZoneEntry[], env: Runtime['env'], mode: TokenMode) {
  const tokens: string[] = [];
  const missing: string[] = [];
  for (const { zone } of zones) {
    try {
      tokens.push(readToken(env, zone.credential, mode));
    } catch (error) {
      missing.push(`${zone.zone}: ${(error as Error).message}`);
    }
  }
  return { tokens, missing };
}

/**
 * The Action: validate, plan (and comment on the pull request), apply the
 * reviewed plan on main, or report drift. Returns the exit code.
 */
export async function runAction(rt: Runtime): Promise<number> {
  const command = input(rt.env, 'command') as Command;
  if (!COMMANDS.includes(command)) {
    rt.error(`command must be validate, plan, apply or drift, not "${command}"`);
    return 1;
  }

  const dir = resolve(rt.cwd, input(rt.env, 'zones') || 'zones');
  const { zones, diagnostics, errors } = loadZones(dir);
  for (const message of errors) rt.error(message);
  for (const d of diagnostics) rt.log(`${githubAnnotation({ ...d, file: relative(rt.cwd, d.file) })}\n`);
  if (errors.length > 0 || diagnostics.length > 0) {
    rt.summary('❌ The zone files have problems; see the annotations. Nothing was read from Cloudflare.\n');
    return 1;
  }
  if (command === 'validate') {
    rt.summary(`✔ ${files(zones.length)} valid\n`);
    return 0;
  }

  // apply checks the ref before it reads a single token
  if (command === 'apply' && rt.env.GITHUB_REF !== MAIN) {
    rt.error(`apply runs only on ${MAIN}, not ${rt.env.GITHUB_REF}: nothing was read or written`);
    return 1;
  }

  const { tokens, missing } = tokensFor(zones, rt.env, command === 'apply' ? 'edit' : 'read');
  if (command === 'plan' && tokens.length === 0) {
    rt.summary(
      `✔ ${files(zones.length)} valid. The plan skipped: this run has no Cloudflare token, as on a fork or Dependabot pull request.\n`,
    );
    return 0;
  }
  if (missing.length > 0) {
    for (const message of missing) rt.error(message);
    return 1;
  }

  const githubToken = input(rt.env, 'github-token');
  const gh = () => {
    if (!githubToken) {
      throw new Error('the github-token input is empty: it is needed to comment, read pull requests and open issues');
    }
    return new GitHub(githubToken, rt.env.GITHUB_REPOSITORY!, rt.fetch);
  };

  let zone = '';
  try {
    // apply: snapshot every zone before anything else, and plan from it
    const snapshots = join(rt.env.RUNNER_TEMP || tmpdir(), 'zonekeeper-snapshots');
    const planned: Planned[] = [];
    for (const [index, entry] of zones.entries()) {
      zone = entry.zone.zone;
      const api = await connectZone(entry.zone, tokens[index]!, rt.fetch);
      let live;
      if (command === 'apply') {
        live = await api.listRecords();
        mkdirSync(snapshots, { recursive: true });
        writeFileSync(join(snapshots, `${zone}.json`), `${JSON.stringify(live, null, 2)}\n`, 'utf8');
      }
      planned.push({ entry, api, plan: await planZone(entry.zone, api, live) });
    }
    zone = '';
    if (command === 'apply') rt.output('snapshot-dir', snapshots);

    const plans = planOf(planned);
    const fp = fingerprint(plans);
    rt.output('fingerprint', fp);

    if (command === 'drift') {
      rt.summary(plansMarkdown(plans, fp));
      const report = await reportDrift(gh(), plans);
      const parts = Object.entries(report).filter(([, z]) => z.length > 0).map(([what, z]) => `${what} ${z.join(', ')}`);
      rt.log(`drift: ${parts.length > 0 ? parts.join('; ') : 'nothing to report'}\n`);
      return 0;
    }

    if (command === 'plan') {
      rt.summary(plansMarkdown(plans, fp));
      if (rt.env.GITHUB_EVENT_NAME === 'pull_request') {
        const event = JSON.parse(readFileSync(rt.env.GITHUB_EVENT_PATH!, 'utf8')) as {
          pull_request: { number: number; head: { sha: string } };
        };
        const pr = event.pull_request;
        await upsertPlanComment(gh(), pr.number, renderComment(plans, fp, actionVersion(), pr.head.sha));
      }
      return 0;
    }

    // apply
    if (managedCount(plans) === 0) {
      rt.summary(plansMarkdown(plans, fp));
      rt.log('No managed changes: nothing to apply.\n');
      return 0;
    }
    const sha = rt.env.GITHUB_SHA!;
    let reviewedIn: string;
    if (rt.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && input(rt.env, 'allow-unreviewed') === 'true') {
      rt.log('::warning::allow-unreviewed: applying a plan no pull request reviewed (break-glass, started by hand)\n');
      reviewedIn = 'no pull request (allow-unreviewed)';
    } else {
      const api = gh();
      const pr = (await api.pullsForCommit(sha)).find((p) => p.merge_commit_sha === sha);
      const comment = pr && findPlanComment(await api.listIssueComments(pr.number));
      const editor = comment && (await api.commentEditor(comment.node_id));
      const reviewed = comment && readFingerprint(comment.body);
      const why = !pr
        ? 'no pull request merged this commit'
        : !reviewed
          ? `#${pr.number} has no Zonekeeper plan comment`
          : editor !== undefined && editor !== BOT
            ? `the plan comment on #${pr.number} was last edited by ${editor}, not ${BOT}`
            : undefined;
      if (why !== undefined) {
        rt.summary(plansMarkdown(plans, fp));
        rt.error(
          `no reviewed plan for ${sha.slice(0, 7)}: ${why}; nothing was written. To apply anyway, run the workflow by hand with allow-unreviewed: true after checking the plan in the summary`,
        );
        return 1;
      }
      if (reviewed !== fp) {
        rt.summary(
          `${plansMarkdown(plans, fp)}\n**The plan changed since #${pr!.number} was reviewed.** ` +
            'If a record was changed outside the zone files (in the Cloudflare dashboard, say), undo the change and re-run this job: the plan then matches the review. ' +
            'Otherwise check the plan above and run the workflow by hand with `allow-unreviewed: true`.\n',
        );
        rt.error(`the plan changed since #${pr!.number} was reviewed: reviewed ${reviewed}, now ${fp}; nothing was written`);
        return 1;
      }
      reviewedIn = `#${pr!.number}`;
    }

    // before any write, so a failed apply still shows what it was writing
    rt.log(`applying the plan reviewed in ${reviewedIn} (${fp})\n`);
    const lines: string[] = [];
    for (const { entry, api, plan } of planned) {
      zone = entry.zone.zone;
      const result = await applyPlanned(entry.zone, plan, api);
      const line = `✔ ${zone}: created ${result.created}, updated ${result.updated}, deleted ${result.deleted}; post-apply verification clean`;
      rt.log(`${line}\n`);
      lines.push(`- ${line}`);
    }
    rt.summary(`${plansMarkdown(plans, fp)}\nApplied the plan reviewed in ${reviewedIn}:\n\n${lines.join('\n')}\n`);
    return 0;
  } catch (error) {
    rt.error(`${zone ? `${zone}: ` : ''}${(error as Error).message}`);
    return 1;
  }
}

/* v8 ignore next 3 -- reason: the entry point runs only when GitHub
   starts the bundled Action; tests call runAction with a fake runtime */
if (import.meta.main) {
  process.exitCode = await runAction(actionsRuntime());
}
