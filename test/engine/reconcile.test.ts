import { describe, expect, it } from 'vitest';
import { applyAndVerify, planZone } from '../../src/engine/reconcile.ts';
import type { DeclaredRecord, DnsApi, LiveRecord, ZoneFile } from '../../src/engine/types.ts';

const ZONE = 'example.com';

const zoneWith = (records: DeclaredRecord[]): ZoneFile => ({
  zone: ZONE,
  zoneId: '0123456789abcdef0123456789abcdef',
  credential: 'personal',
  records,
});

const www: DeclaredRecord = {
  name: 'www',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  managed: true,
};

/**
 * An in-memory zone. `honourWrites: false` models a write the API
 * acknowledged but that did not take, which the re-plan must catch.
 */
function memoryZone(initial: LiveRecord[], honourWrites = true, dnssec = 'active'): DnsApi & { records: LiveRecord[] } {
  let next = 100;
  const zone = {
    records: [...initial],
    async dnssecStatus() {
      return dnssec;
    },
    async listRecords() {
      return zone.records.map((r) => ({ ...r }));
    },
    async createRecord(body: object) {
      const b = body as Record<string, unknown>;
      const created: LiveRecord = {
        id: `r${next++}`,
        name: String(b.name),
        type: b.type as LiveRecord['type'],
        content: String(b.content ?? ''),
        proxied: b.proxied as boolean | undefined,
        ttl: Number(b.ttl),
        comment: (b.comment as string) || null,
      };
      if (honourWrites) zone.records.push(created);
      return created;
    },
    async updateRecord(id: string, body: object) {
      const b = body as Record<string, unknown>;
      const index = zone.records.findIndex((r) => r.id === id);
      const updated = { ...zone.records[index]!, content: String(b.content) };
      if (honourWrites) zone.records[index] = updated;
      return updated;
    },
    async deleteRecord(id: string) {
      if (honourWrites) zone.records = zone.records.filter((r) => r.id !== id);
    },
  };
  return zone;
}

describe('applyAndVerify', () => {
  it('applies the managed plan and returns it with the counts', async () => {
    const api = memoryZone([]);
    const { plan, result } = await applyAndVerify(zoneWith([www]), api);
    expect(plan.managed.map((item) => item.action)).toEqual(['create']);
    expect(result).toEqual({ created: 1, updated: 0, deleted: 0 });
    expect(api.records.map((r) => r.name)).toEqual(['www.example.com']);
  });

  it('fails, naming each leftover, when a write did not take', async () => {
    const api = memoryZone([], false);
    await expect(applyAndVerify(zoneWith([www]), api)).rejects.toThrow(
      /post-apply verification failed: 1 managed change\(s\) remain:\n {2}- create A www/,
    );
  });

  it('ignores protected and undeclared differences in the re-plan', async () => {
    const undeclared: LiveRecord = {
      id: 'r1',
      name: 'old.example.com',
      type: 'A',
      content: '192.0.2.9',
      ttl: 1,
      comment: null,
    };
    const api = memoryZone([undeclared]);
    const { result } = await applyAndVerify(zoneWith([www]), api);
    expect(result.deleted).toBe(0);
    expect(api.records.map((r) => r.id)).toContain('r1');
  });
});

describe('planZone', () => {
  const agents: LiveRecord = {
    id: 'a1',
    name: '_index._agents.example.com',
    type: 'SVCB',
    content: '',
    data: { priority: 1, target: 'www.example.com.', value: 'alpn="\\"h2\\"" port="443"' },
    ttl: 1,
    comment: null,
  };
  const warning =
    'DNSSEC is disabled, so DNS-AID scanners treat the _agents SVCB records as unvalidated: enable DNSSEC for this zone in Cloudflare (Zonekeeper never changes it)';

  it('carries the DNSSEC status in the plan', async () => {
    const plan = await planZone(zoneWith([www]), memoryZone([], true, 'pending'));
    expect(plan.dnssec).toBe('pending');
    expect(plan.managed.map((item) => item.action)).toEqual(['create']);
  });

  it('warns when the zone publishes _agents SVCB records and DNSSEC is not active', async () => {
    expect((await planZone(zoneWith([]), memoryZone([agents], true, 'disabled'))).warnings).toEqual([warning]);
  });

  it('counts an _agents SVCB record the plan is about to create', async () => {
    const declared: DeclaredRecord = {
      name: '_agents',
      type: 'SVCB',
      data: { priority: 1, target: 'www.example.com.' },
      managed: true,
    };
    const plan = await planZone(zoneWith([declared]), memoryZone([], true, 'disabled'));
    expect(plan.warnings).toEqual([warning]);
  });

  it('does not warn when DNSSEC is active, or when there are no _agents records', async () => {
    expect((await planZone(zoneWith([]), memoryZone([agents]))).warnings).toEqual([]);
    expect((await planZone(zoneWith([www]), memoryZone([], true, 'disabled'))).warnings).toEqual([]);
  });

  it('ignores an _agents record the zone file marks absent', async () => {
    const absent: DeclaredRecord = { name: '_mcp._agents', type: 'SVCB', data: { priority: 1, target: '.' }, managed: true, state: 'absent' };
    expect((await planZone(zoneWith([absent]), memoryZone([], true, 'disabled'))).warnings).toEqual([]);
  });

  it('is what applyAndVerify plans with', async () => {
    const { plan } = await applyAndVerify(zoneWith([www]), memoryZone([], true, 'disabled'));
    expect(plan.dnssec).toBe('disabled');
  });
});
