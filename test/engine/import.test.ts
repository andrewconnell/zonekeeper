import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/engine/diff.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { fromCfDns, importLive } from '../../src/engine/import.ts';
import { GENERIC_REASON, protectedReason } from '../../src/engine/recognize.ts';
import { hasDrift, type LiveRecord, type RecordType } from '../../src/engine/types.ts';
import { validateSchema } from '../../src/engine/validate.ts';
import { AGENTS_API_VALUE } from '../fixtures/cloudflare/agents-records.ts';

const ZONE = 'example.com';
const ID = '0123456789abcdef0123456789abcdef';
let next = 0;
const live = (type: string, name: string, over: Partial<LiveRecord> = {}): LiveRecord => ({
  id: `r${(next += 1)}`,
  name: name === '@' ? ZONE : `${name}.${ZONE}`,
  type: type as RecordType,
  content: '',
  proxied: false,
  ttl: 1,
  comment: null,
  ...over,
});

/** Every supported type, in the shapes the Cloudflare API returns. */
const zoneRecords: LiveRecord[] = [
  live('A', '@', { content: '192.0.2.1', proxied: true }),
  live('AAAA', 'www', { content: '2001:db8::1', proxied: true, comment: 'web front', tags: ['team:web'] }),
  live('CNAME', 'blog', { content: 'example.net', comment: '' }),
  live('MX', '@', { content: 'mail.example.net', priority: 10, proxied: undefined }),
  live('TXT', '@', { content: '"v=spf1 include:_spf.example.net -all"', proxied: undefined }),
  live('TXT', 'long', { content: '"part one" "part two"', proxied: undefined }),
  live('TXT', 'plain', { content: 'hello world', proxied: undefined, ttl: 3600 }),
  live('SRV', '_sip._tcp', {
    content: '1 443 sip.example.net',
    data: { priority: 10, weight: 1, port: 443, target: 'sip.example.net' },
    priority: 10,
  }),
  live('CAA', '@', { content: '0 issue "letsencrypt.org"', data: { flags: 0, tag: 'issue', value: 'letsencrypt.org' } }),
  live('DS', 'child', {
    content: '2371 13 2 abcd',
    data: { key_tag: 2371, algorithm: 13, digest_type: 2, digest: 'ABCDEF0123456789' },
  }),
  live('SVCB', '_mcp._agents', {
    content: '',
    data: { priority: 1, target: 'www.example.com.', value: AGENTS_API_VALUE },
    priority: 1,
  }),
  live('HTTPS', '@', { content: '', data: { priority: 1, target: '.', value: 'alpn="h3,h2" port="443"' }, priority: 1 }),
  live('NS', 'sub', { content: 'ns1.example.net' }),
  live('TXT', 'padded', { content: '"  padded  "', proxied: undefined }),
];

const run = (records: LiveRecord[]) => importLive(ZONE, ID, 'default', records);

describe('importLive', () => {
  it('produces a zone whose first plan shows no changes', () => {
    const { zone, skipped } = run(zoneRecords);
    expect(skipped).toEqual([]);
    expect(validateSchema(zone)).toEqual([]);
    expect(hasDrift(buildPlan(zone, zoneRecords))).toBe(false);
  });

  it('protects every record with its recognized reason', () => {
    const { zone } = run(zoneRecords);
    for (const record of zone.records) {
      expect(record.managed).toBe(false);
      expect(record.state).toBeUndefined();
      const source = zoneRecords.find((r) => r.type === record.type && r.name.startsWith(record.name === '@' ? ZONE : `${record.name}.`))!;
      expect(record.protected).toBe(protectedReason(source, ZONE));
    }
    expect(zone.records.find((r) => r.name === 'plain')!.protected).toBe(GENERIC_REASON);
  });

  it('pins the zone and names the credential', () => {
    const { zone } = importLive(ZONE, ID, 'personal', zoneRecords);
    expect(zone.zone).toBe(ZONE);
    expect(zone.zoneId).toBe(ID);
    expect(zone.credential).toBe('personal');
  });

  it('sets the mail check only for a real MX', () => {
    expect(run(zoneRecords).zone.checks).toEqual({ mail: 'present' });
    const nullMx = live('MX', '@', { content: '.', priority: 0 });
    expect(run([nullMx]).zone.checks).toBeUndefined();
    expect(run([live('A', '@', { content: '192.0.2.1' })]).zone.checks).toBeUndefined();
  });

  it('writes only the fields each type can carry', () => {
    const byName = (name: string, type: string) => run(zoneRecords).zone.records.find((r) => r.name === name && r.type === type)!;
    expect(byName('@', 'A')).toMatchObject({ content: '192.0.2.1', proxied: true, ttl: 1 });
    expect(byName('www', 'AAAA')).toMatchObject({ comment: 'web front', tags: ['team:web'] });
    expect(byName('blog', 'CNAME')).not.toHaveProperty('comment');
    expect(byName('blog', 'CNAME')).not.toHaveProperty('tags');
    expect(byName('@', 'MX')).toMatchObject({ content: 'mail.example.net', priority: 10 });
    expect(byName('@', 'MX')).not.toHaveProperty('proxied');
    expect(byName('@', 'TXT')).not.toHaveProperty('proxied');
    expect(byName('@', 'TXT').content).toBe('v=spf1 include:_spf.example.net -all');
    expect(byName('long', 'TXT').content).toBe('"part one" "part two"');
    expect(byName('plain', 'TXT')).toMatchObject({ content: 'hello world', ttl: 3600 });
    const srv = byName('_sip._tcp', 'SRV');
    expect(srv).not.toHaveProperty('content');
    expect(srv).not.toHaveProperty('priority');
    expect(srv.data).toEqual({ priority: 10, weight: 1, port: 443, target: 'sip.example.net' });
    expect(byName('_mcp._agents', 'SVCB').data).toEqual({
      priority: 1,
      target: 'www.example.com.',
      params: { alpn: ['h2', 'h3'], port: 443 },
    });
  });

  it('orders records by name with the apex first, then type, then content', () => {
    const { zone } = run([...zoneRecords].reverse());
    expect(zone.records.map((r) => `${r.name} ${r.type}`)).toEqual([
      '@ A',
      '@ CAA',
      '@ HTTPS',
      '@ MX',
      '@ TXT',
      '_mcp._agents SVCB',
      '_sip._tcp SRV',
      'blog CNAME',
      'child DS',
      'long TXT',
      'padded TXT',
      'plain TXT',
      'sub NS',
      'www AAAA',
    ]);
    const two = run([live('A', 'x', { content: '192.0.2.9' }), live('A', 'x', { content: '192.0.2.2' })]);
    expect(two.zone.records.map((r) => r.content)).toEqual(['192.0.2.2', '192.0.2.9']);
    const same = run([live('A', 'x', { content: '192.0.2.2', ttl: 60 }), live('A', 'x', { content: '192.0.2.2', ttl: 120 })]);
    expect(same.zone.records.map((r) => r.ttl)).toEqual([60, 120]);
  });

  it('drops Cloudflare-owned records without listing them', () => {
    const owned = live('CNAME', 'worker', { content: 'example.workers.dev', locked: true });
    const result = run([owned, ...zoneRecords]);
    expect(result.zone.records.some((r) => r.name === 'worker')).toBe(false);
    expect(result.skipped).toEqual([]);
  });

  it('skips and lists records the zone file cannot describe', () => {
    const result = run([
      ...zoneRecords,
      live('TLSA', '_25._tcp.mail', { content: '3 1 1 abcd' }),
      live('PTR', '1.2', { content: 'host.example.com' }),
      live('HTTPS', 'doh', { content: '', data: { priority: 1, target: '.', value: 'alpn="h2" dohpath="/q{?dns}"' } }),
    ]);
    expect(result.skipped).toEqual(['HTTPS doh', 'PTR 1.2', 'TLSA _25._tcp.mail']);
    expect(result.zone.records).toHaveLength(zoneRecords.length);
    expect(validateSchema(result.zone)).toEqual([]);
  });
});

describe('fromCfDns', () => {
  const source = parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'cf-dns', 'example.com.yaml'), 'utf8')) as {
    records: Array<Record<string, unknown>>;
  };

  it('keeps every record and every choice, in source order', () => {
    const zone = fromCfDns(source, 'example.com', 'default');
    expect(zone.zone).toBe('example.com');
    expect(zone.zoneId).toBe(ID);
    expect(zone.credential).toBe('default');
    expect(zone.checks).toEqual({ mail: 'present' });
    expect(zone.records.map((r) => `${r.name} ${r.type}`)).toEqual(source.records.map((r) => `${r.name as string} ${r.type as string}`));
    for (const [index, record] of zone.records.entries()) {
      if (record.type === 'SVCB') continue;
      expect(record).toEqual(source.records[index]);
    }
    expect(validateSchema(zone)).toEqual([]);
  });

  it('turns an SVCB value string into params', () => {
    const svcb = fromCfDns(source, 'example.com', 'default').records.find((r) => r.type === 'SVCB')!;
    expect(svcb.data).toEqual({ priority: 1, target: 'www.example.com.', params: { alpn: ['h2', 'h3'], port: 443 } });
    expect(svcb).toMatchObject({ managed: true, comment: 'DNS-AID MCP endpoint' });
  });

  it('gives a record with no comment no comment', () => {
    const srv = fromCfDns(source, 'example.com', 'default').records.find((r) => r.type === 'SRV')!;
    expect(srv).not.toHaveProperty('comment');
  });

  it('drops keys cf-dns never had', () => {
    const extra = { ...source, records: [{ ...source.records[0], colour: 'blue' }] };
    expect(fromCfDns(extra, 'example.com', 'personal').records[0]).not.toHaveProperty('colour');
  });

  it('looks the zone up by name when the source pins no zoneId', () => {
    const { zoneId: _, ...unpinned } = source as { zoneId?: string };
    expect(fromCfDns(unpinned, 'example.com', 'default')).not.toHaveProperty('zoneId');
  });

  it('refuses a file for another zone', () => {
    expect(() => fromCfDns(source, 'example.org', 'default')).toThrow(/zone example\.com, not example\.org/);
  });

  it.each([
    ['a map without zone or records', { foo: 'bar' }],
    ['nothing', null],
    ['a list', []],
    ['records that are not a list', { zone: 'example.com', records: 'x' }],
    ['a record that is not a map', { zone: 'example.com', records: ['x'] }],
  ])('refuses %s', (_, data) => {
    expect(() => fromCfDns(data, 'example.com', 'default')).toThrow(/not a cf-dns zone file/);
  });
});
