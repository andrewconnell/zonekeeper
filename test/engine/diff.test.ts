import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/engine/diff.ts';
import { hasDrift } from '../../src/engine/types.ts';
import type { DeclaredRecord, LiveRecord, ZoneFile } from '../../src/engine/types.ts';
import { agentsRecords } from '../fixtures/cloudflare/agents-records.ts';

const ZONE = 'example.com';
const zoneWith = (records: DeclaredRecord[]): ZoneFile => ({
  zone: ZONE,
  zoneId: '0123456789abcdef0123456789abcdef',
  credential: 'personal',
  records,
});

const liveA = (over: Partial<LiveRecord> = {}): LiveRecord => ({
  id: 'r1',
  name: 'www.example.com',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  ttl: 1,
  comment: null,
  ...over,
});

const declaredA = (over: Partial<DeclaredRecord> = {}): DeclaredRecord => ({
  name: 'www',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  managed: true,
  ...over,
});

describe('buildPlan — managed records', () => {
  it('reports noop when declared matches live', () => {
    const plan = buildPlan(zoneWith([declaredA()]), [liveA()]);
    expect(plan.managed).toHaveLength(1);
    expect(plan.managed[0].action).toBe('noop');
    expect(hasDrift(plan)).toBe(false);
  });

  it('reports create when declared has no live counterpart', () => {
    const plan = buildPlan(zoneWith([declaredA()]), []);
    expect(plan.managed[0].action).toBe('create');
  });

  it('reports update with the changed fields', () => {
    const plan = buildPlan(zoneWith([declaredA({ content: '192.0.2.9' })]), [liveA()]);
    expect(plan.managed[0].action).toBe('update');
    expect(plan.managed[0].fields).toContain('content');
    expect(plan.managed[0].live?.id).toBe('r1');
  });

  it('detects a comment-only change', () => {
    const plan = buildPlan(zoneWith([declaredA({ comment: 'new note' })]), [liveA()]);
    expect(plan.managed[0].action).toBe('update');
    expect(plan.managed[0].fields).toEqual(['comment']);
  });

  it('leaves a live comment alone when the declaration has none', () => {
    const plan = buildPlan(zoneWith([declaredA()]), [liveA({ comment: 'set in the dashboard' })]);
    expect(plan.managed[0].action).toBe('noop');
  });

  it('manages comment: "" as empty, so a live comment is a difference', () => {
    const plan = buildPlan(zoneWith([declaredA({ comment: '' })]), [liveA({ comment: 'set in the dashboard' })]);
    expect(plan.managed[0].action).toBe('update');
    expect(plan.managed[0].fields).toEqual(['comment']);
  });

  it('treats comment: "" as matching a live record with no comment', () => {
    const plan = buildPlan(zoneWith([declaredA({ comment: '' })]), [liveA({ comment: null })]);
    expect(plan.managed[0].action).toBe('noop');
  });

  it('reports delete for state: absent when the record still exists', () => {
    const plan = buildPlan(zoneWith([declaredA({ state: 'absent' })]), [liveA()]);
    expect(plan.managed[0].action).toBe('delete');
  });

  it('reports noop for state: absent when the record is already gone', () => {
    const plan = buildPlan(zoneWith([declaredA({ state: 'absent' })]), []);
    expect(plan.managed[0].action).toBe('noop');
  });
});

describe('buildPlan — protected records', () => {
  it('puts a differing protected record in the protected bucket, never managed', () => {
    const declared = declaredA({ managed: false, protected: 'mail', content: '192.0.2.9' });
    const plan = buildPlan(zoneWith([declared]), [liveA()]);
    expect(plan.managed).toHaveLength(0);
    expect(plan.protected).toHaveLength(1);
    expect(plan.protected[0].action).toBe('update');
    expect(plan.protected[0].reason).toBe('mail');
    expect(hasDrift(plan)).toBe(true);
  });

  it('reports noop for a matching protected record', () => {
    const declared = declaredA({ managed: false, protected: 'mail' });
    const plan = buildPlan(zoneWith([declared]), [liveA()]);
    expect(plan.protected[0].action).toBe('noop');
    expect(hasDrift(plan)).toBe(false);
  });
});

describe('buildPlan — undeclared records', () => {
  it('reports a live record absent from the declaration and never deletes it', () => {
    const plan = buildPlan(zoneWith([]), [liveA()]);
    expect(plan.undeclared).toHaveLength(1);
    expect(plan.undeclared[0].action).toBe('delete');
    expect(plan.undeclared[0].managed).toBe(false);
    expect(plan.managed).toHaveLength(0);
    expect(hasDrift(plan)).toBe(true);
  });
});

describe('buildPlan — ambiguous (type, name) groups', () => {
  const txt = (content: string, over: Partial<DeclaredRecord> = {}): DeclaredRecord => ({
    name: '@',
    type: 'TXT',
    content,
    managed: true,
    ...over,
  });
  const liveTxt = (id: string, content: string): LiveRecord => ({
    id,
    name: 'example.com',
    type: 'TXT',
    content,
    ttl: 1,
    comment: null,
  });

  it('matches multiple same-name TXT records on content', () => {
    const plan = buildPlan(
      zoneWith([txt('one'), txt('two')]),
      [liveTxt('a', 'two'), liveTxt('b', 'one')],
    );
    expect(plan.managed.every((item) => item.action === 'noop')).toBe(true);
    expect(plan.undeclared).toHaveLength(0);
  });

  it('treats a content edit in an ambiguous group as delete plus create', () => {
    const plan = buildPlan(
      zoneWith([txt('one'), txt('three')]),
      [liveTxt('a', 'one'), liveTxt('b', 'two')],
    );
    const actions = plan.managed.map((item) => item.action).sort();
    expect(actions).toEqual(['create', 'noop']);
    expect(plan.undeclared).toHaveLength(1);
    expect(plan.undeclared[0].live?.id).toBe('b');
  });

  const editLive = () => [liveTxt('a', 'one'), liveTxt('b', 'two')];

  it('warns when a create sits beside an undeclared record', () => {
    const plan = buildPlan(zoneWith([txt('one'), txt('three')]), editLive());
    expect(plan.warnings).toEqual([
      'TXT @: a new value is created beside undeclared `two`. Did you mean to replace it? Declare the old value with `managed: true` and `state: absent`.',
    ]);
  });

  it('names every undeclared value in the group once', () => {
    const plan = buildPlan(zoneWith([txt('three'), txt('four')]), editLive());
    expect(plan.warnings).toEqual([
      'TXT @: a new value is created beside undeclared `one`, `two`. Did you mean to replace them? Declare the old values with `managed: true` and `state: absent`.',
    ]);
  });

  it('keeps a value containing backticks inside one code span', () => {
    const plan = buildPlan(zoneWith([txt('one'), txt('three')]), [
      liveTxt('a', 'one'),
      liveTxt('b', 'a`b'),
      liveTxt('c', '`x'),
      liveTxt('d', ''),
    ]);
    expect(plan.warnings![0]).toContain('undeclared ``a`b``, `` `x ``, `  `.');
  });

  it('does not warn without a create', () => {
    const plan = buildPlan(zoneWith([txt('one')]), editLive());
    expect(plan.warnings).toEqual([]);
  });

  it('does not warn for a protected create', () => {
    const plan = buildPlan(
      zoneWith([txt('one'), txt('three', { managed: false, protected: 'vendor' })]),
      editLive(),
    );
    expect(plan.warnings).toEqual([]);
  });

  it('does not warn across groups', () => {
    const plan = buildPlan(zoneWith([declaredA()]), [liveTxt('b', 'two')]);
    expect(plan.managed[0].action).toBe('create');
    expect(plan.warnings).toEqual([]);
  });
});

describe('buildPlan — SVCB and HTTPS params', () => {
  const agents = (params: Record<string, unknown>, priority = 1): DeclaredRecord =>
    ({
      name: '_index._agents',
      type: 'SVCB',
      data: { priority, target: 'www.example.com.', params },
      managed: true,
    }) as DeclaredRecord;

  it("matches declared params against Cloudflare's API value for the _agents records", () => {
    const plan = buildPlan(zoneWith([agents({ port: 443, alpn: ['h2', 'h3'] })]), [agentsRecords[0]!]);
    expect(plan.managed[0]!.action).toBe('noop');
  });

  it('reports a reordered ALPN list as a content change', () => {
    const plan = buildPlan(zoneWith([agents({ alpn: ['h3', 'h2'], port: 443 })]), [agentsRecords[0]!]);
    expect(plan.managed[0]!.action).toBe('update');
    expect(plan.managed[0]!.fields).toEqual(['content']);
  });

  it('reports a changed target or priority as a content change', () => {
    const plan = buildPlan(zoneWith([agents({ alpn: ['h2', 'h3'], port: 443 }, 2)]), [agentsRecords[0]!]);
    expect(plan.managed[0]!.fields).toEqual(['content']);
  });

  it('treats no params as an empty value, for HTTPS too', () => {
    const declared = { name: '@', type: 'HTTPS', data: { priority: 0, target: 'cdn.example.net.' }, managed: true } as DeclaredRecord;
    const live: LiveRecord = { ...agentsRecords[0]!, name: 'example.com', type: 'HTTPS', data: { priority: 0, target: 'cdn.example.net.', value: '' } };
    expect(buildPlan(zoneWith([declared]), [live]).managed[0]!.action).toBe('noop');
  });
});

describe('buildPlan — Cloudflare-owned records', () => {
  const workerDomain = (over: Partial<LiveRecord> = {}): LiveRecord =>
    liveA({ id: 'cf1', name: 'api.example.com', meta: { read_only: true }, ...over });

  it('lists a read-only live record as Cloudflare-owned, never as undeclared drift', () => {
    const plan = buildPlan(zoneWith([]), [workerDomain()]);
    expect(plan.undeclared).toEqual([]);
    expect(plan.cloudflareOwned).toEqual([
      { action: 'noop', managed: false, key: 'A api', live: workerDomain(), reason: 'Cloudflare owns this record (read-only)' },
    ]);
    expect(hasDrift(plan)).toBe(false);
  });

  it('treats a locked record the same way', () => {
    const plan = buildPlan(zoneWith([]), [workerDomain({ meta: undefined, locked: true })]);
    expect(plan.cloudflareOwned!.map((item) => item.key)).toEqual(['A api']);
  });

  it('skips a declaration that targets a Cloudflare-owned record, with a warning, instead of planning a write', () => {
    const plan = buildPlan(zoneWith([declaredA({ name: 'api', content: '192.0.2.9' })]), [workerDomain()]);
    expect(plan.managed).toEqual([]);
    expect(plan.warnings).toEqual([
      'A api: Cloudflare owns this record (read-only), so Zonekeeper ignores its declaration; remove it from the zone file',
    ]);
  });

  it('ignores a top-level priority on a type apply never sends it for', () => {
    const plan = buildPlan(zoneWith([{ name: 'www', type: 'A', content: '192.0.2.1', proxied: true, priority: 10, managed: true }]), [liveA()]);
    expect(plan.managed.map((item) => item.action)).toEqual(['noop']);
  });

  it('carries MTA-STS advice as a warning', () => {
    const plan = buildPlan(zoneWith([{ name: '_mta-sts', type: 'TXT', content: 'v=STSv1; id=1', managed: true }]), []);
    expect(plan.warnings).toEqual([expect.stringMatching(/^TXT _mta-sts announces an MTA-STS policy, but no mta-sts host/)]);
  });

  it('starts with no warnings and no DNSSEC status', () => {
    const plan = buildPlan(zoneWith([declaredA()]), [liveA()]);
    expect(plan.warnings).toEqual([]);
    expect(plan.cloudflareOwned).toEqual([]);
    expect(plan.dnssec).toBeUndefined();
  });
});
