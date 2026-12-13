import { describe, expect, it } from 'vitest';
import type { DeclaredRecord, Plan, ZoneFile } from '../../src/engine/types.ts';

describe('type surface', () => {
  it('models a managed record', () => {
    const record: DeclaredRecord = {
      name: '@',
      type: 'A',
      content: '192.0.2.1',
      proxied: true,
      managed: true,
    };
    expect(record.managed).toBe(true);
  });

  it('models a protected record with a reason', () => {
    const record: DeclaredRecord = {
      name: '@',
      type: 'MX',
      content: 'mail.example.net',
      priority: 0,
      managed: false,
      protected: 'production mail delivery — MX',
    };
    expect(record.protected).toContain('mail');
  });

  it('models an empty plan with three buckets', () => {
    const plan: Plan = { managed: [], protected: [], undeclared: [] };
    expect(Object.keys(plan)).toEqual(['managed', 'protected', 'undeclared']);
  });

  it('models a zone file', () => {
    const zone: ZoneFile = {
      zone: 'example.com',
      zoneId: '0123456789abcdef0123456789abcdef',
      credential: 'personal',
      records: [],
    };
    expect(zone.records).toHaveLength(0);
  });
});
