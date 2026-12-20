import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN_MARKER } from '../../src/action/comment.ts';
import { runAction } from '../../src/action/main.ts';
import type { Runtime } from '../../src/action/runtime.ts';
import { actionVersion } from '../../src/action/version.ts';
import type { LiveRecord } from '../../src/engine/types.ts';
import { fakeCloudflare, type FakeZone } from '../helpers/fake-cloudflare.ts';
import { fakeGitHub } from '../helpers/fake-github.ts';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const ID_COM = 'ab'.repeat(16);
const ID_NET = '0123456789abcdef0123456789abcdef';
const SHA = 'c0ffee'.padEnd(40, '0');
const HEAD = 'feed'.padEnd(40, '1');

const READ = { ZONEKEEPER_PERSONAL_READ: 'personal-read', ZONEKEEPER_SIDE_PROJECT_READ: 'side-read' };
const EDIT = { ZONEKEEPER_PERSONAL_EDIT: 'personal-edit', ZONEKEEPER_SIDE_PROJECT_EDIT: 'side-edit' };

const live = (over: Partial<LiveRecord>): LiveRecord => ({
  id: 'r1',
  name: 'www.example.com',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  ttl: 1,
  comment: null,
  ...over,
});

/** Live zones matching test/fixtures/zones. */
function inSync(): FakeZone[] {
  return [
    {
      id: ID_COM,
      name: 'example.com',
      records: [
        live({ id: 'mx', name: 'example.com', type: 'MX', content: 'mail.example.net', priority: 0, proxied: undefined }),
        live({ id: 'www' }),
      ],
    },
    { id: ID_NET, name: 'example.net', records: [live({ id: 'cname', name: 'www.example.net', type: 'CNAME', content: 'example.com' })] },
  ];
}

/** www.example.com missing live: one managed create. */
function oneCreate(): FakeZone[] {
  const zones = inSync();
  zones[0]!.records = zones[0]!.records.filter((r) => r.id !== 'www');
  return zones;
}

interface Setup {
  command: string;
  env?: Record<string, string>;
  zones?: string;
  cf?: ReturnType<typeof fakeCloudflare>;
  gh?: ReturnType<typeof fakeGitHub>;
  event?: object;
}

async function act(setup: Setup) {
  const cwd = mkdtempSync(join(tmpdir(), 'zk-action-'));
  cpSync(join(FIXTURES, setup.zones ?? 'zones'), join(cwd, 'zones'), { recursive: true });
  const temp = mkdtempSync(join(tmpdir(), 'zk-runner-'));
  const eventPath = join(temp, 'event.json');
  writeFileSync(eventPath, JSON.stringify(setup.event ?? {}));
  const cf = setup.cf ?? fakeCloudflare(inSync());
  const gh = setup.gh ?? fakeGitHub();
  const log: string[] = [];
  const errors: string[] = [];
  const summary: string[] = [];
  const outputs: Record<string, string> = {};
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) =>
    String(input).startsWith('https://api.github.com') ? gh.fetch(input, init) : cf.fetch(input, init)) as typeof fetch;
  const rt: Runtime = {
    env: {
      INPUT_COMMAND: setup.command,
      'INPUT_GITHUB-TOKEN': 'gh-token',
      GITHUB_REPOSITORY: 'example/zones',
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_SHA: SHA,
      GITHUB_REF: 'refs/pull/7/merge',
      RUNNER_TEMP: temp,
      ...setup.env,
    },
    fetch: fetchImpl,
    cwd,
    log: (s) => log.push(s),
    error: (s) => errors.push(s),
    summary: (s) => summary.push(s),
    output: (name, value) => (outputs[name] = value),
  };
  const code = await runAction(rt);
  return { code, log: log.join(''), errors, summary: summary.join(''), outputs, cf, gh, temp };
}

const PR = { pull_request: { number: 7, head: { sha: HEAD } } };
const writes = (cf: ReturnType<typeof fakeCloudflare>) => cf.calls.filter((c) => c.method !== 'GET');
const onMain = (extra: Record<string, string> = {}) => ({ ...EDIT, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', ...extra });

describe('runAction: inputs and validation', () => {
  it('exits 1 on an unknown or missing command', async () => {
    expect((await act({ command: 'deploy' })).errors).toEqual([
      'command must be validate, plan, apply or drift, not "deploy"',
    ]);
    expect((await act({ command: '' })).code).toBe(1);
  });

  it('validates every zone file and says so', async () => {
    const { code, summary, cf } = await act({ command: 'validate' });
    expect(code).toBe(0);
    expect(summary).toBe('✔ 2 zone files valid\n');
    expect(cf.calls).toEqual([]);
  });

  it('annotates an invalid zone file and does nothing else, whatever the command', async () => {
    for (const command of ['validate', 'plan', 'apply', 'drift']) {
      const { code, log, summary, cf } = await act({ command, zones: 'zones-mixed', env: { ...READ, ...onMain() } });
      expect(code).toBe(1);
      expect(log).toMatch(/^::error file=zones\/example\.\w+\.yaml,line=\d+,col=\d+::/m);
      expect(summary).toContain('zone files have problems');
      expect(cf.calls).toEqual([]);
    }
  });

  it('counts one zone file in the singular', async () => {
    const one = mkdtempSync(join(tmpdir(), 'zk-one-'));
    cpSync(join(FIXTURES, 'zones', 'example.net.yaml'), join(one, 'example.net.yaml'));
    const { summary } = await act({ command: 'validate', env: { INPUT_ZONES: one } });
    expect(summary).toBe('✔ 1 zone file valid\n');
  });

  it('reports a missing zones folder', async () => {
    const { code, errors } = await act({ command: 'validate', env: { INPUT_ZONES: 'nowhere' } });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/^no zones folder at /);
  });
});

describe('runAction: plan', () => {
  it('plans every zone, writes the summary and the fingerprint, and comments on the pull request', async () => {
    const { code, summary, outputs, gh } = await act({ command: 'plan', env: READ, event: PR, cf: fakeCloudflare(oneCreate()) });
    expect(code).toBe(0);
    expect(outputs.fingerprint).toMatch(/^zk1:[0-9a-f]{64}$/);
    expect(summary).toContain('# DNS plan: example.com');
    expect(summary).toContain(`Fingerprint: \`${outputs.fingerprint}\``);
    const [comment] = gh.state.comments.get(7)!;
    expect(comment!.body.startsWith(PLAN_MARKER)).toBe(true);
    expect(comment!.body).toContain('**1 managed change** will be applied');
    expect(comment!.body).toContain(`zonekeeper ${actionVersion()} · feed111`);
    expect(comment!.body).toContain(`<!-- zonekeeper:fingerprint=${outputs.fingerprint} -->`);
  });

  it('updates the same comment on the next run', async () => {
    const gh = fakeGitHub();
    await act({ command: 'plan', env: READ, event: PR, gh });
    await act({ command: 'plan', env: READ, event: PR, gh, cf: fakeCloudflare(oneCreate()) });
    expect(gh.state.comments.get(7)).toHaveLength(1);
    expect(gh.state.comments.get(7)![0]!.body).toContain('**1 managed change**');
  });

  it('does not comment outside a pull request', async () => {
    const { code, gh } = await act({ command: 'plan', env: { ...READ, GITHUB_EVENT_NAME: 'push' } });
    expect(code).toBe(0);
    expect(gh.calls).toEqual([]);
  });

  it('validates only, and succeeds, when the run has no Cloudflare token at all', async () => {
    const { code, summary, cf, gh } = await act({ command: 'plan', event: PR });
    expect(code).toBe(0);
    expect(summary).toContain(
      'plan skipped: this run has no Cloudflare token, as on a fork or Dependabot pull request',
    );
    expect(cf.calls).toEqual([]);
    expect(gh.calls).toEqual([]);
  });

  it('fails when some tokens are set and others are not', async () => {
    const { code, errors, cf } = await act({ command: 'plan', env: { ZONEKEEPER_PERSONAL_READ: 'r' }, event: PR });
    expect(code).toBe(1);
    expect(errors).toEqual([
      'example.net: ZONEKEEPER_SIDE_PROJECT_READ is not set: it holds the read token for credential "side-project"',
    ]);
    expect(cf.calls).toEqual([]);
  });

  it('fails when the plan comment is not written by the workflow token', async () => {
    const { code, errors } = await act({ command: 'plan', env: READ, event: PR, gh: fakeGitHub({ login: 'octocat' }) });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/^the plan comment was posted as octocat/);
  });

  it('needs a github-token to comment', async () => {
    const { code, errors } = await act({ command: 'plan', env: { ...READ, 'INPUT_GITHUB-TOKEN': '' }, event: PR });
    expect(code).toBe(1);
    expect(errors).toEqual(['the github-token input is empty: it is needed to comment, read pull requests and open issues']);
  });
});

/** Run plan on a PR to get its comment, then return the GitHub fake with the PR merged as SHA. */
async function reviewed(zones: () => FakeZone[]) {
  const gh = fakeGitHub();
  await act({ command: 'plan', env: READ, event: PR, gh, cf: fakeCloudflare(zones()) });
  gh.state.pulls.set(SHA, [{ number: 7, merge_commit_sha: SHA, merged_at: '2026-12-02T00:00:00Z' }]);
  return gh;
}

describe('runAction: apply', () => {
  it('refuses any ref but main before reading a token', async () => {
    const { code, errors, cf } = await act({ command: 'apply', env: { ...EDIT, GITHUB_REF: 'refs/heads/feature' } });
    expect(code).toBe(1);
    expect(errors).toEqual(['apply runs only on refs/heads/main, not refs/heads/feature: nothing was read or written']);
    expect(cf.calls).toEqual([]);
  });

  it('needs every edit token', async () => {
    const { code, errors, cf } = await act({ command: 'apply', env: onMain({ ZONEKEEPER_PERSONAL_EDIT: '' }) });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/^example\.com: ZONEKEEPER_PERSONAL_EDIT is not set/);
    expect(cf.calls).toEqual([]);
  });

  it('snapshots every zone, and stops successfully when nothing managed changes', async () => {
    const { code, outputs, log, gh, cf, temp } = await act({ command: 'apply', env: onMain() });
    expect(code).toBe(0);
    expect(outputs['snapshot-dir']).toBe(join(temp, 'zonekeeper-snapshots'));
    const saved = JSON.parse(readFileSync(join(temp, 'zonekeeper-snapshots', 'example.com.json'), 'utf8')) as LiveRecord[];
    expect(saved.map((r) => r.id)).toEqual(['mx', 'www']);
    expect(log).toContain('No managed changes: nothing to apply.');
    expect(gh.calls).toEqual([]);
    expect(writes(cf)).toEqual([]);
    // the plan came from the snapshot: one listing per zone
    expect(cf.calls.filter((c) => c.path.includes('/dns_records')).length).toBe(2);
  });

  it('applies the reviewed plan when the fingerprints match', async () => {
    const gh = await reviewed(oneCreate);
    const cf = fakeCloudflare(oneCreate());
    const { code, log, summary, outputs } = await act({ command: 'apply', env: onMain(), gh, cf });
    expect(code).toBe(0);
    expect(writes(cf).map((c) => c.method)).toEqual(['POST']);
    const applying = `applying the plan reviewed in #7 (${outputs.fingerprint})`;
    expect(log).toContain(applying);
    expect(log.indexOf(applying)).toBeLessThan(log.indexOf('✔ example.com'));
    expect(new Set(cf.calls.map((c) => c.token))).toEqual(new Set(['personal-edit', 'side-edit']));
    expect(log).toContain('✔ example.com: created 1, updated 0, deleted 0; post-apply verification clean');
    expect(summary).toContain('reviewed in #7');
  });

  it('trusts a plan comment the bot itself edited on a later push', async () => {
    const gh = await reviewed(oneCreate);
    await act({ command: 'plan', env: READ, event: PR, gh, cf: fakeCloudflare(oneCreate()) });
    expect(gh.state.comments.get(7)).toHaveLength(1);
    const cf = fakeCloudflare(oneCreate());
    const { code, errors } = await act({ command: 'apply', env: onMain(), gh, cf });
    expect(errors).toEqual([]);
    expect(code).toBe(0);
    expect(writes(cf)).toHaveLength(1);
  });

  it('ignores a plan comment someone else edited, and writes nothing', async () => {
    const gh = await reviewed(oneCreate);
    const [comment] = gh.state.comments.get(7)!;
    gh.state.editors.set(comment!.node_id, 'octocat');
    const cf = fakeCloudflare(oneCreate());
    const { code, errors } = await act({ command: 'apply', env: onMain(), gh, cf });
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/^no reviewed plan for c0ffee0: the plan comment on #7 was last edited by octocat, not github-actions\[bot\]/);
    expect(writes(cf)).toEqual([]);
  });

  it('picks the merged PR by merge_commit_sha', async () => {
    const gh = await reviewed(oneCreate);
    gh.state.comments.set(8, [{ id: 99, node_id: 'IC_99', body: `${PLAN_MARKER}\n<!-- zonekeeper:fingerprint=zk1:other -->`, user: { login: 'github-actions[bot]' }, created_at: '2026-12-03T00:00:00Z' }]);
    gh.state.pulls.set(SHA, [
      { number: 8, merge_commit_sha: 'f'.repeat(40), merged_at: null },
      { number: 7, merge_commit_sha: SHA, merged_at: '2026-12-02T00:00:00Z' },
    ]);
    const cf = fakeCloudflare(oneCreate());
    expect((await act({ command: 'apply', env: onMain(), gh, cf })).code).toBe(0);
    expect(writes(cf)).toHaveLength(1);
  });

  it('writes nothing on a fingerprint mismatch, and says what to do', async () => {
    const gh = await reviewed(oneCreate);
    const zones = oneCreate();
    zones[1]!.records = [];
    const cf = fakeCloudflare(zones);
    const { code, errors, summary } = await act({ command: 'apply', env: onMain(), gh, cf });
    expect(code).toBe(1);
    expect(writes(cf)).toEqual([]);
    expect(errors[0]).toMatch(/^the plan changed since #7 was reviewed: reviewed zk1:[0-9a-f]{64}, now zk1:[0-9a-f]{64}; nothing was written/);
    expect(summary).toContain('undo the change and re-run this job');
    expect(summary).toContain('allow-unreviewed');
    expect(summary).toContain('# DNS plan: example.net');
  });

  it('fails when the push has no reviewed plan', async () => {
    for (const pulls of [[], [{ number: 7, merge_commit_sha: SHA, merged_at: 'x' }]]) {
      const gh = fakeGitHub();
      gh.state.pulls.set(SHA, pulls);
      const cf = fakeCloudflare(oneCreate());
      const { code, errors } = await act({ command: 'apply', env: onMain(), gh, cf });
      expect(code).toBe(1);
      expect(errors[0]).toMatch(/^no reviewed plan for c0ffee0: /);
      expect(writes(cf)).toEqual([]);
    }
  });

  it('applies unreviewed only on workflow_dispatch with allow-unreviewed, and warns', async () => {
    const cf = fakeCloudflare(oneCreate());
    const dispatched = await act({
      command: 'apply',
      env: onMain({ GITHUB_EVENT_NAME: 'workflow_dispatch', 'INPUT_ALLOW-UNREVIEWED': 'true' }),
      cf,
    });
    expect(dispatched.code).toBe(0);
    expect(dispatched.log).toContain('::warning::allow-unreviewed: applying a plan no pull request reviewed');
    expect(dispatched.log).toContain(`applying the plan reviewed in no pull request (allow-unreviewed) (${dispatched.outputs.fingerprint})`);
    expect(writes(cf)).toHaveLength(1);

    const pushed = await act({ command: 'apply', env: onMain({ 'INPUT_ALLOW-UNREVIEWED': 'true' }), cf: fakeCloudflare(oneCreate()) });
    expect(pushed.code).toBe(1);
  });

  it('reports a failed write by zone', async () => {
    const gh = await reviewed(oneCreate);
    const cf = fakeCloudflare(oneCreate(), { failWrites: true });
    const { code, errors, log } = await act({ command: 'apply', env: onMain(), gh, cf });
    expect(code).toBe(1);
    // the log names what it was writing, even though the write failed
    expect(log).toMatch(/applying the plan reviewed in #7 \(zk1:[0-9a-f]{64}\)/);
    expect(errors).toEqual(['example.com: Cloudflare API 500: 500: write refused']);
  });
});

describe('runAction: drift', () => {
  it('plans read-only and keeps the drift issues', async () => {
    const zones = inSync();
    zones[1]!.records.push(live({ id: 'x', name: 'extra.example.net' }));
    const cf = fakeCloudflare(zones);
    const { code, log, gh } = await act({ command: 'drift', env: { ...READ, GITHUB_EVENT_NAME: 'schedule' }, cf });
    expect(code).toBe(0);
    expect(writes(cf)).toEqual([]);
    expect(gh.state.issues.map((i) => i.title)).toEqual(['Zonekeeper: drift in example.net']);
    expect(log).toContain('drift: opened example.net');
  });

  it('says so when there is nothing to report, and snapshots to the system temp folder without RUNNER_TEMP', async () => {
    const quiet = await act({ command: 'drift', env: { ...READ, GITHUB_EVENT_NAME: 'schedule' } });
    expect(quiet.log).toContain('drift: nothing to report');
    const applied = await act({ command: 'apply', env: onMain({ RUNNER_TEMP: '' }) });
    expect(applied.code).toBe(0);
    expect(applied.outputs['snapshot-dir']).toBe(join(tmpdir(), 'zonekeeper-snapshots'));
  });

  it('needs every read token', async () => {
    const { code } = await act({ command: 'drift', env: { GITHUB_EVENT_NAME: 'schedule' } });
    expect(code).toBe(1);
  });
});
