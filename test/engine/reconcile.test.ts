import { describe, expect, it } from 'vitest';
import { applyAndVerify } from '../../src/engine/reconcile.ts';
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
function memoryZone(initial: LiveRecord[], honourWrites = true): DnsApi & { records: LiveRecord[] } {
  let next = 100;
  const zone = {
    records: [...initial],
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
