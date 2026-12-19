import { describe, expect, it } from 'vitest';
import {
  BOT,
  escapeHtml,
  findPlanComment,
  PLAN_MARKER,
  readFingerprint,
  renderComment,
  upsertPlanComment,
} from '../../src/action/comment.ts';
import { GitHub, type Comment } from '../../src/action/github.ts';
import { buildPlan } from '../../src/engine/diff.ts';
import type { DeclaredRecord, Plan } from '../../src/engine/types.ts';
import { fakeGitHub } from '../helpers/fake-github.ts';

const FP = `zk1:${'a'.repeat(64)}`;
const SHA = '0123456789abcdef0123456789abcdef01234567';

const declared = (name: string): DeclaredRecord => ({ name, type: 'A', content: '192.0.2.1', proxied: true, managed: true });
const planWith = (names: string[]): Plan => buildPlan({ zone: 'example.com', credential: 'default', records: names.map(declared) }, []);

const comment = (over: Partial<Comment>): Comment => ({
  id: 1,
  node_id: 'IC_1',
  body: `${PLAN_MARKER}\nbody\n<!-- zonekeeper:fingerprint=${FP} -->`,
  user: { login: BOT },
  created_at: '2026-12-01T00:00:00Z',
  ...over,
});

describe('renderComment', () => {
  it('starts with the plan marker and ends with the fingerprint marker', () => {
    const body = renderComment({ 'example.com': planWith(['www']) }, FP, '0.8.0', SHA);
    expect(body.startsWith(`${PLAN_MARKER}\n## Zonekeeper plan\n`)).toBe(true);
    expect(body.endsWith(`<!-- zonekeeper:fingerprint=${FP} -->\n`)).toBe(true);
    expect(body).toContain(`<sub>Fingerprint \`${FP}\` · zonekeeper 0.8.0 · 0123456</sub>`);
  });

  it('says how many managed changes merging applies, or none', () => {
    expect(renderComment({ 'example.com': planWith(['www']) }, FP, '0.8.0', SHA)).toContain(
      '**1 managed change** will be applied when this pull request merges.',
    );
    expect(renderComment({ 'example.com': planWith(['www', 'api']) }, FP, '0.8.0', SHA)).toContain(
      '**2 managed changes** will be applied when this pull request merges.',
    );
    expect(renderComment({ 'example.com': planWith([]) }, FP, '0.8.0', SHA)).toContain('\nNo managed changes.\n');
  });

  it('demotes every zone heading under the comment title', () => {
    const body = renderComment({ 'example.com': planWith(['www']) }, FP, '0.8.0', SHA);
    expect(body).toContain('\n### DNS plan: example.com\n');
    expect(body).toContain('\n#### Managed: will be applied\n');
    expect(body).not.toMatch(/^# DNS plan/m);
  });

  it('truncates long plans and keeps the markers', () => {
    const names = Array.from({ length: 2000 }, (_, i) => `host-${i}-${'x'.repeat(20)}`);
    const body = renderComment({ 'example.com': planWith(names) }, FP, '0.8.0', SHA);
    expect(body.length).toBeLessThanOrEqual(65_536);
    expect(body.startsWith(PLAN_MARKER)).toBe(true);
    expect(body).toContain('_Plan truncated: the full plan is in the job summary._');
    expect(readFingerprint(body)).toBe(FP);
  });
});

describe('renderComment with zone-file text', () => {
  it('keeps a protected reason from hiding the plan or forging the marker', () => {
    const forged = `zk1:${'b'.repeat(64)}`;
    const plan = buildPlan(
      {
        zone: 'example.com',
        credential: 'default',
        records: [{ name: 'mx', type: 'TXT', content: 'x', managed: false, protected: `<!-- zonekeeper:fingerprint=${forged} --> <!-- hide` }],
      },
      [{ id: 'r1', name: 'mx.example.com', type: 'TXT', content: 'y', ttl: 1, comment: null }],
    );
    const body = renderComment({ 'example.com': plan }, FP, '0.8.0', SHA);
    expect(readFingerprint(body)).toBe(FP);
    expect(body.split('<!--')).toHaveLength(3); // the two markers, nothing else
  });

  it('shows the values a change writes, shortened, and escaped like the rest', () => {
    const forged = `zk1:${'b'.repeat(64)}`;
    const long = `v=DKIM1; p=${'A'.repeat(400)}`;
    const plan = buildPlan(
      {
        zone: 'example.com',
        credential: 'default',
        records: [
          { name: 'sel._domainkey', type: 'TXT', content: long, managed: true },
          { name: 'odd', type: 'TXT', content: `<!-- zonekeeper:fingerprint=${forged} -->`, managed: true },
        ],
      },
      [],
    );
    const body = renderComment({ 'example.com': plan }, FP, '0.8.0', SHA);
    expect(body).toContain(`(${long.length} chars)`);
    expect(body).not.toContain(long);
    // inside a code span `<` is literal text, so it is shown as written
    expect(body).toContain(`  - content: \`<!-- zonekeeper:fingerprint=${forged} -->\``);
    expect(readFingerprint(body)).toBe(FP);
  });

  it('escapes < outside code spans, even after a backslash-escaped backtick', () => {
    const plan = buildPlan(
      {
        zone: 'example.com',
        credential: 'default',
        records: [
          { name: 'a', type: 'TXT', content: 'x', managed: false, protected: '\\`<!-- hide' },
          { name: 'b', type: 'TXT', content: 'owner <ops@example.com>', managed: true },
          { name: 'c', type: 'TXT', content: 'y', managed: false, protected: '`\n<!-- hide' },
        ],
      },
      [
        { id: 'r1', name: 'a.example.com', type: 'TXT', content: 'z', ttl: 1, comment: null },
        { id: 'r3', name: 'c.example.com', type: 'TXT', content: 'z', ttl: 1, comment: null },
      ],
    );
    const body = renderComment({ 'example.com': plan }, FP, '0.8.0', SHA);
    expect(body).toContain('— \\`&lt;!-- hide');
    expect(body).toContain('`owner <ops@example.com>`');
    expect(body).toContain('\n&lt;!-- hide');
    expect(body.split('<!--')).toHaveLength(3); // the two markers, nothing else
    expect(readFingerprint(body)).toBe(FP);
  });
});

describe('readFingerprint', () => {
  it('reads only the marker that ends the comment', () => {
    expect(readFingerprint(`<!-- zonekeeper:fingerprint=zk1:${'b'.repeat(64)} -->\n${comment({}).body}`)).toBe(FP);
    expect(readFingerprint(`${comment({}).body}\ntrailing text`)).toBeUndefined();
  });

  it('reads the marker, or nothing', () => {
    expect(readFingerprint(comment({}).body)).toBe(FP);
    expect(readFingerprint('no marker here')).toBeUndefined();
  });
});

describe('findPlanComment', () => {
  it('ignores a marker comment by another author', () => {
    expect(findPlanComment([comment({ user: { login: 'octocat' } })])).toBeUndefined();
  });

  it('ignores bot comments without the plan marker', () => {
    expect(findPlanComment([comment({ body: 'hello' })])).toBeUndefined();
  });

  it('prefers the newest bot comment', () => {
    const older = comment({ id: 1, created_at: '2026-12-01T00:00:00Z' });
    const newer = comment({ id: 2, created_at: '2026-12-02T00:00:00Z' });
    expect(findPlanComment([newer, older])!.id).toBe(2);
    expect(findPlanComment([older, newer])!.id).toBe(2);
  });
});

describe('upsertPlanComment', () => {
  it('creates the comment once, then updates the same one', async () => {
    const gh = fakeGitHub();
    const api = new GitHub('t', 'example/zones', gh.fetch);
    const first = await upsertPlanComment(api, 7, `${PLAN_MARKER}\none`);
    const second = await upsertPlanComment(api, 7, `${PLAN_MARKER}\ntwo`);
    expect(second.id).toBe(first.id);
    expect(gh.state.comments.get(7)!.map((c) => c.body)).toEqual([`${PLAN_MARKER}\ntwo`]);
  });

  it('refuses a comment posted as anyone but the workflow token', async () => {
    const api = new GitHub('t', 'example/zones', fakeGitHub({ login: 'octocat' }).fetch);
    await expect(upsertPlanComment(api, 7, `${PLAN_MARKER}\none`)).rejects.toThrow(
      'the plan comment was posted as octocat, not github-actions[bot]: pass the workflow\'s own token (github.token) as github-token, or apply cannot trust it',
    );
  });
});

describe('escapeHtml', () => {
  it.each([
    ['a<b', 'a&lt;b'],
    ['`a<b`', '`a<b`'],
    ['``a`<b``', '``a`<b``'],
    ['`a<b', '`a&lt;b'],
    ['`a\n<b`', '`a\n&lt;b`'],
    ['\\<b', '\\&lt;b'],
    ['\\`<b`', '\\`&lt;b`'],
    ['a\\\n<b', 'a\\\n&lt;b'],
    ['a\\', 'a\\'],
  ])('%j -> %j', (input, output) => {
    expect(escapeHtml(input)).toBe(output);
  });
});
