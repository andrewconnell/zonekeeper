import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/engine/diff.ts';
import { fingerprint, managedCount } from '../../src/engine/fingerprint.ts';
import type { DeclaredRecord, LiveRecord, Plan, ZoneFile } from '../../src/engine/types.ts';

const zoneWith = (zone: string, records: DeclaredRecord[]): ZoneFile => ({
  zone,
  credential: 'default',
  records,
});

const live = (over: Partial<LiveRecord> = {}): LiveRecord => ({
  id: 'r1',
  name: 'www.example.com',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  ttl: 1,
  comment: null,
  ...over,
});

const declared = (over: Partial<DeclaredRecord> = {}): DeclaredRecord => ({
  name: 'www',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  managed: true,
  ...over,
});

/** A create (new), an update (www) and a delete (old), all managed. */
function basePlans(over: { content?: string; liveId?: string; ttl?: number; zone?: string } = {}) {
  const zone = over.zone ?? 'example.com';
  const plan = buildPlan(
    zoneWith(zone, [
      declared({ content: over.content ?? '192.0.2.2', ttl: over.ttl }),
      declared({ name: 'new', content: '192.0.2.9' }),
      declared({ name: 'old', state: 'absent' }),
    ]),
    [
      live({ id: over.liveId ?? 'r1', name: `www.${zone}` }),
      live({ id: 'r2', name: `old.${zone}` }),
    ],
  );
  return { [zone]: plan };
}

describe('fingerprint', () => {
  it('is zk1 and 64 hex', () => {
    expect(fingerprint(basePlans())).toMatch(/^zk1:[0-9a-f]{64}$/);
  });

  it('ignores noop, protected, undeclared and Cloudflare-owned items', () => {
    const base = fingerprint(basePlans());
    const plans = basePlans();
    const plan = plans['example.com']!;
    const extra = { action: 'update' as const, managed: false, key: 'TXT x', live: live({ id: 'p' }) };
    plan.managed.push({ action: 'noop', managed: true, key: 'A same' });
    plan.protected.push(extra);
    plan.undeclared.push({ ...extra, action: 'delete' });
    plan.cloudflareOwned = [{ ...extra, action: 'noop' }];
    expect(fingerprint(plans)).toBe(base);
  });

  it('changes when a desired value, a live id, a field or the zone changes', () => {
    const base = fingerprint(basePlans());
    expect(fingerprint(basePlans({ content: '192.0.2.3' }))).not.toBe(base);
    expect(fingerprint(basePlans({ liveId: 'other' }))).not.toBe(base);
    expect(fingerprint(basePlans({ ttl: 300 }))).not.toBe(base);
    expect(fingerprint(basePlans({ zone: 'example.net' }))).not.toBe(base);
  });

  it('changes when the live value of a record it updates or deletes changes', () => {
    // a dashboard edit between review and merge: same fields, same id, new value
    const updates = (liveContent: string) =>
      fingerprint({ 'example.com': buildPlan(zoneWith('example.com', [declared({ content: '192.0.2.2' })]), [live({ content: liveContent })]) });
    expect(updates('192.0.2.3')).not.toBe(updates('192.0.2.1'));
    const deletes = (liveContent: string) =>
      fingerprint({ 'example.com': buildPlan(zoneWith('example.com', [declared({ state: 'absent' })]), [live({ content: liveContent })]) });
    expect(deletes('192.0.2.3')).not.toBe(deletes('192.0.2.1'));
  });

  it('does not depend on item or zone order', () => {
    const a = { ...basePlans(), ...basePlans({ zone: 'example.net' }) };
    const b = { ...basePlans({ zone: 'example.net' }), ...basePlans() };
    for (const plan of Object.values(b)) plan.managed.reverse();
    expect(fingerprint(b)).toBe(fingerprint(a));
  });

  it('does not depend on the order of items that share a key', () => {
    const txt = (content: string) => declared({ name: '@', type: 'TXT', content, proxied: undefined });
    const one = buildPlan(zoneWith('example.com', [txt('a'), txt('b')]), []);
    const two = buildPlan(zoneWith('example.com', [txt('b'), txt('a')]), []);
    expect(one.managed[0]!.key).toBe(one.managed[1]!.key);
    expect(fingerprint({ 'example.com': two })).toBe(fingerprint({ 'example.com': one }));
  });

  it('an empty managed bucket hashes like no zones', () => {
    const quiet = buildPlan(zoneWith('example.com', [declared()]), [live()]);
    expect(fingerprint({ 'example.com': quiet })).toBe(fingerprint({}));
  });
});

describe('managedCount', () => {
  it('counts non-noop managed items across zones', () => {
    const plans: Record<string, Plan> = { ...basePlans(), ...basePlans({ zone: 'example.net' }) };
    expect(managedCount(plans)).toBe(6);
    expect(managedCount({})).toBe(0);
  });
});
