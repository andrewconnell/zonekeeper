import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { addCredentialEnv, renderWorkflow } from '../../src/engine/workflow.ts';

const SHA = 'f'.repeat(40);
const opts = { zonesDir: 'zones', credentials: ['default'], actionSha: SHA, actionVersion: '0.8.0', zones: ['example.com'] };

interface Job {
  if?: string;
  environment?: string;
  permissions: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress': boolean };
  env: Record<string, string>;
  steps: { uses?: string; with?: Record<string, unknown>; if?: string }[];
}
interface Workflow {
  on: Record<string, { paths?: string[]; branches?: string[] } | { cron: string }[]>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}
const workflow = (text = renderWorkflow(opts)) => parse(text) as Workflow;

describe('renderWorkflow', () => {
  it('reads contents only at the top, and grants each job only what it needs', () => {
    const w = workflow();
    expect(w.permissions).toEqual({ contents: 'read' });
    expect(w.jobs.plan!.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
    expect(w.jobs.apply!.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' });
    expect(w.jobs.drift!.permissions).toEqual({ contents: 'read', issues: 'write' });
  });

  it('gives the edit token to the apply job only, in the zonekeeper-apply environment', () => {
    const w = workflow(renderWorkflow({ ...opts, credentials: ['default', 'side-project'] }));
    const read = {
      ZONEKEEPER_DEFAULT_READ: '${{ secrets.ZONEKEEPER_DEFAULT_READ }}',
      ZONEKEEPER_SIDE_PROJECT_READ: '${{ secrets.ZONEKEEPER_SIDE_PROJECT_READ }}',
    };
    expect(w.jobs.plan!.env).toEqual(read);
    expect(w.jobs.drift!.env).toEqual(read);
    expect(w.jobs.apply!.env).toEqual({
      ZONEKEEPER_DEFAULT_EDIT: '${{ secrets.ZONEKEEPER_DEFAULT_EDIT }}',
      ZONEKEEPER_SIDE_PROJECT_EDIT: '${{ secrets.ZONEKEEPER_SIDE_PROJECT_EDIT }}',
    });
    expect(w.jobs.apply!.environment).toBe('zonekeeper-apply');
    expect(w.jobs.plan!.environment).toBeUndefined();
  });

  it('runs apply only on main, and plan and drift on their own events', () => {
    const { jobs } = workflow();
    expect(jobs.apply!.if).toContain("github.ref == 'refs/heads/main'");
    expect(jobs.apply!.if).toContain("github.event_name == 'push'");
    expect(jobs.apply!.if).toContain('inputs.allow-unreviewed');
    expect(jobs.plan!.if).toBe("github.event_name == 'pull_request'");
    expect(jobs.drift!.if).toContain("github.event_name == 'schedule'");
  });

  it('serialises applies and cancels superseded plans', () => {
    const { jobs } = workflow();
    expect(jobs.apply!.concurrency).toEqual({ group: 'zonekeeper-apply', 'cancel-in-progress': false });
    expect(jobs.plan!.concurrency).toEqual({
      group: 'zonekeeper-plan-${{ github.event.pull_request.number }}',
      'cancel-in-progress': true,
    });
  });

  it('pins every action by SHA with its version, and never persists credentials', () => {
    const { jobs } = workflow();
    for (const job of Object.values(jobs)) {
      for (const step of job.steps.filter((s) => s.uses)) expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
      const checkout = job.steps.find((s) => s.uses?.startsWith('actions/checkout@'))!;
      expect(checkout.with).toEqual({ 'persist-credentials': false });
    }
    expect(renderWorkflow(opts)).toContain(`uses: andrewconnell/zonekeeper@${SHA} # v0.8.0`);
    expect(renderWorkflow(opts)).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v\d/);
  });

  it('uploads the snapshots whatever the apply did', () => {
    const steps = workflow().jobs.apply!.steps;
    const upload = steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))!;
    expect(upload.if).toContain('always()');
    expect(upload.with!.path).toBe('${{ steps.apply.outputs.snapshot-dir }}');
    // a re-run of the job (the mismatch recovery) must not collide with the first attempt's artifact
    expect(upload.with!.name).toBe('zonekeeper-snapshots-${{ github.run_id }}-${{ github.run_attempt }}');
  });

  it('filters push and pull_request to the zones folder and this workflow', () => {
    const w = workflow(renderWorkflow({ ...opts, zonesDir: 'infra/dns' }));
    const paths = ['infra/dns/**', '.github/workflows/zonekeeper.yml'];
    expect(w.on.pull_request).toEqual({ paths });
    expect(w.on.push).toEqual({ branches: ['main'], paths });
    for (const job of Object.values(w.jobs)) {
      const step = job.steps.find((s) => s.uses?.startsWith('andrewconnell/zonekeeper@'))!;
      expect(step.with!.zones).toBe('infra/dns');
    }
  });

  it('picks a stable daily schedule from the zone names', () => {
    const cron = (zones: string[]) => (workflow(renderWorkflow({ ...opts, zones })).on.schedule as { cron: string }[])[0]!.cron;
    expect(cron(['example.com'])).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
    expect(cron(['example.com', 'example.net'])).toBe(cron(['example.net', 'example.com']));
    expect(cron(['example.com'])).not.toBe(cron(['example.org']));
  });

  it('is the committed example', () => {
    const example = readFileSync(join(import.meta.dirname, '..', '..', 'examples', '.github', 'workflows', 'zonekeeper.yml'), 'utf8');
    expect(example).toBe(renderWorkflow({ ...opts, actionSha: '0'.repeat(40), actionVersion: '0.0.0' }));
  });
});

describe('addCredentialEnv', () => {
  it('adds a new credential to each job, keeping comments, and is idempotent', () => {
    const text = `# kept\n${renderWorkflow(opts)}`;
    const { text: once, added, unplaced } = addCredentialEnv(text, ['default', 'side-project']);
    expect(added).toEqual([
      'jobs.plan.env.ZONEKEEPER_SIDE_PROJECT_READ',
      'jobs.apply.env.ZONEKEEPER_SIDE_PROJECT_EDIT',
      'jobs.drift.env.ZONEKEEPER_SIDE_PROJECT_READ',
    ]);
    expect(unplaced).toEqual([]);
    expect(once.startsWith('# kept\n')).toBe(true);
    expect(workflow(once).jobs.apply!.env.ZONEKEEPER_SIDE_PROJECT_EDIT).toBe('${{ secrets.ZONEKEEPER_SIDE_PROJECT_EDIT }}');
    expect(addCredentialEnv(once, ['default', 'side-project'])).toEqual({ text: once, added: [], unplaced: [] });
  });

  it('leaves the text byte-identical when nothing is missing', () => {
    const text = renderWorkflow(opts);
    expect(addCredentialEnv(text, ['default']).text).toBe(text);
  });

  it('creates a job env block that is missing', () => {
    const text = 'jobs:\n  plan:\n    runs-on: ubuntu-latest\n  apply:\n    runs-on: ubuntu-latest\n  drift:\n    runs-on: ubuntu-latest\n';
    const { text: out } = addCredentialEnv(text, ['default']);
    expect(workflow(out).jobs.plan!.env).toEqual({ ZONEKEEPER_DEFAULT_READ: '${{ secrets.ZONEKEEPER_DEFAULT_READ }}' });
  });

  it('places nothing in an env that is not a map, and reports its lines', () => {
    for (const env of ['env:', 'env: ${{ fromJSON(vars.ENV) }}']) {
      const text = `jobs:\n  plan:\n    ${env}\n  apply:\n    env: {}\n  drift:\n    env: {}\n`;
      const { added, unplaced } = addCredentialEnv(text, ['default']);
      expect(unplaced).toEqual(['jobs.plan.env.ZONEKEEPER_DEFAULT_READ: ${{ secrets.ZONEKEEPER_DEFAULT_READ }}']);
      expect(added).toEqual(['jobs.apply.env.ZONEKEEPER_DEFAULT_EDIT', 'jobs.drift.env.ZONEKEEPER_DEFAULT_READ']);
    }
  });

  it('leaves a workflow with YAML errors alone and reports every line', () => {
    const text = 'jobs:\n  plan: [\n';
    const { text: out, added, unplaced } = addCredentialEnv(text, ['default']);
    expect(out).toBe(text);
    expect(added).toEqual([]);
    expect(unplaced).toHaveLength(3);
  });

  it('prints env lines it cannot place', () => {
    const text = renderWorkflow(opts).replace('\n  plan:\n', '\n  preview:\n');
    const { unplaced, added } = addCredentialEnv(text, ['default', 'side-project']);
    expect(unplaced).toEqual(['jobs.plan.env.ZONEKEEPER_SIDE_PROJECT_READ: ${{ secrets.ZONEKEEPER_SIDE_PROJECT_READ }}']);
    expect(added).toHaveLength(2);
  });
});
