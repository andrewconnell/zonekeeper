import { describe, expect, it } from 'vitest';
import { reportDrift } from '../../src/action/drift.ts';
import { GitHub } from '../../src/action/github.ts';
import { buildPlan } from '../../src/engine/diff.ts';
import type { Plan } from '../../src/engine/types.ts';
import { fakeGitHub } from '../helpers/fake-github.ts';

const clean = (zone: string): Plan => buildPlan({ zone, credential: 'default', records: [] }, []);
const drifting = (zone: string): Plan =>
  buildPlan({ zone, credential: 'default', records: [] }, [
    { id: 'r1', name: `old.${zone}`, type: 'A', content: '192.0.2.9', ttl: 1, comment: null },
  ]);

function setup() {
  const gh = fakeGitHub();
  return { gh, api: new GitHub('t', 'example/zones', gh.fetch) };
}

describe('reportDrift', () => {
  it('opens one issue per drifting zone, with the marker and the plan', async () => {
    const { gh, api } = setup();
    const result = await reportDrift(api, { 'example.com': drifting('example.com'), 'example.net': clean('example.net') });
    expect(result).toEqual({ opened: ['example.com'], updated: [], closed: [] });
    expect(gh.state.issues).toHaveLength(1);
    expect(gh.state.issues[0]!.title).toBe('Zonekeeper: drift in example.com');
    expect(gh.state.issues[0]!.body).toMatch(/^<!-- zonekeeper:drift zone=example.com -->\n/);
    expect(gh.state.issues[0]!.body).toContain('# DNS plan: example.com');
  });

  it('escapes zone-file text the way the plan comment does', async () => {
    const { gh, api } = setup();
    const plan = buildPlan(
      {
        zone: 'example.com',
        credential: 'default',
        records: [{ name: 'old', type: 'TXT', content: '<b>', managed: false, protected: '<!-- hide' }],
      },
      [{ id: 'r1', name: 'old.example.com', type: 'TXT', content: '<i>', ttl: 1, comment: null }],
    );
    await reportDrift(api, { 'example.com': plan });
    const body = gh.state.issues[0]!.body!;
    expect(body).toContain('`<i>` → `<b>`');
    expect(body).toContain('— &lt;!-- hide');
    expect(body.split('<!--')).toHaveLength(2); // the drift marker only
  });

  it('shows the drifting values, shortened', async () => {
    const { gh, api } = setup();
    const long = 'x'.repeat(500);
    const plan = buildPlan({ zone: 'example.com', credential: 'default', records: [] }, [
      { id: 'r1', name: 'old.example.com', type: 'TXT', content: long, ttl: 1, comment: null },
    ]);
    await reportDrift(api, { 'example.com': plan });
    expect(gh.state.issues[0]!.body).toContain('(500 chars)');
    expect(gh.state.issues[0]!.body).not.toContain(long);
  });

  it('updates the same issue while the zone still drifts', async () => {
    const { gh, api } = setup();
    await reportDrift(api, { 'example.com': drifting('example.com') });
    const number = gh.state.issues[0]!.number;
    expect(await reportDrift(api, { 'example.com': drifting('example.com') })).toEqual({
      opened: [],
      updated: ['example.com'],
      closed: [],
    });
    expect(gh.state.issues.map((i) => i.number)).toEqual([number]);
  });

  it('closes the issue with a comment when the zone is clean, and does nothing when there is none', async () => {
    const { gh, api } = setup();
    await reportDrift(api, { 'example.com': drifting('example.com') });
    const number = gh.state.issues[0]!.number;
    expect(await reportDrift(api, { 'example.com': clean('example.com') })).toEqual({
      opened: [],
      updated: [],
      closed: ['example.com'],
    });
    expect(gh.state.issues[0]!.state).toBe('closed');
    expect(gh.state.comments.get(number)!.map((c) => c.body)).toEqual([
      'No drift: example.com matches its zone file again.',
    ]);
    expect(await reportDrift(api, { 'example.com': clean('example.com') })).toEqual({ opened: [], updated: [], closed: [] });
  });

  it('ignores a lookalike issue by another author, and other zones\' issues', async () => {
    const { gh, api } = setup();
    gh.state.issues.push(
      { number: 50, title: 'x', body: '<!-- zonekeeper:drift zone=example.com -->', user: { login: 'octocat' }, state: 'open' },
      { number: 51, title: 'y', body: '<!-- zonekeeper:drift zone=example.net -->', user: { login: 'github-actions[bot]' }, state: 'open' },
      { number: 52, title: 'z', body: null, user: { login: 'github-actions[bot]' }, state: 'open' },
    );
    expect(await reportDrift(api, { 'example.com': clean('example.com') })).toEqual({ opened: [], updated: [], closed: [] });
    const result = await reportDrift(api, { 'example.com': drifting('example.com') });
    expect(result.opened).toEqual(['example.com']);
    expect(gh.state.issues.filter((i) => i.state === 'open')).toHaveLength(4);
  });
});
