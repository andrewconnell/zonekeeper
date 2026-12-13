import { describe, expect, it } from 'vitest';
import { canonicalDeclared, canonicalLive, changedFields, fqdn, shortName, unquote } from '../../src/engine/normalize.ts';
import type { DeclaredRecord, LiveRecord } from '../../src/engine/types.ts';

const ZONE = 'example.com';

describe('fqdn / shortName', () => {
  it('expands the apex marker', () => {
    expect(fqdn('@', ZONE)).toBe('example.com');
  });

  it('expands a label', () => {
    expect(fqdn('www', ZONE)).toBe('www.example.com');
  });

  it('leaves an already-qualified name alone', () => {
    expect(fqdn('www.example.com', ZONE)).toBe('www.example.com');
  });

  it('collapses the apex back to the marker', () => {
    expect(shortName('example.com', ZONE)).toBe('@');
  });

  it('collapses a label back', () => {
    expect(shortName('www.example.com', ZONE)).toBe('www');
  });

  it('leaves a name outside the zone alone', () => {
    expect(shortName('www.example.net', ZONE)).toBe('www.example.net');
  });
});

describe('unquote', () => {
  it('strips one surrounding pair of double quotes', () => {
    expect(unquote('"v=spf1 -all"')).toBe('v=spf1 -all');
  });

  it('leaves unquoted values alone', () => {
    expect(unquote('v=spf1 -all')).toBe('v=spf1 -all');
  });

  it('leaves inner quotes alone', () => {
    expect(unquote('a"b')).toBe('a"b');
  });
});

describe('canonicalisation', () => {
  it('treats a declared and live A record with the same values as equal', () => {
    const declared: DeclaredRecord = {
      name: '@',
      type: 'A',
      content: '192.0.2.1',
      proxied: true,
      managed: true,
      comment: 'apex',
    };
    const live: LiveRecord = {
      id: 'r1',
      name: 'example.com',
      type: 'A',
      content: '192.0.2.1',
      proxied: true,
      ttl: 1,
      comment: 'apex',
    };
    expect(canonicalDeclared(declared, ZONE)).toEqual(canonicalLive(live, ZONE));
  });

  it('defaults an omitted ttl to 1 (auto)', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'A', content: '192.0.2.1', managed: true };
    expect(canonicalDeclared(declared, ZONE).ttl).toBe(1);
  });

  it('defaults an omitted proxied to false', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'TXT', content: 'hi', managed: true };
    expect(canonicalDeclared(declared, ZONE).proxied).toBe(false);
  });

  it('normalises a null live comment to an empty string', () => {
    const live: LiveRecord = {
      id: 'r1',
      name: 'x.example.com',
      type: 'TXT',
      content: 'hi',
      ttl: 1,
      comment: null,
    };
    expect(canonicalLive(live, ZONE).comment).toBe('');
  });

  it('ignores quoting differences on TXT content', () => {
    const declared: DeclaredRecord = {
      name: '@',
      type: 'TXT',
      content: 'v=spf1 -all',
      managed: true,
    };
    const live: LiveRecord = {
      id: 'r1',
      name: 'example.com',
      type: 'TXT',
      content: '"v=spf1 -all"',
      ttl: 1,
      comment: null,
    };
    expect(canonicalDeclared(declared, ZONE).payload).toBe(canonicalLive(live, ZONE).payload);
  });

  it('ignores the mirrored top-level priority on a data-typed record', () => {
    // Cloudflare returns SRV with priority BOTH inside data and mirrored to a
    // top-level field. toApiBody never sends the top-level one, so comparing it
    // would report a difference that no apply could ever resolve.
    const declared: DeclaredRecord = {
      name: '_sip._tcp',
      type: 'SRV',
      data: { priority: 100, weight: 1, port: 443, target: 'sip.example.net' },
      managed: true,
    };
    const live: LiveRecord = {
      id: 'r1',
      name: '_sip._tcp.example.com',
      type: 'SRV',
      content: '1 443 sip.example.net',
      data: { priority: 100, weight: 1, port: 443, target: 'sip.example.net' },
      priority: 100,
      ttl: 1,
      comment: null,
    };
    expect(
      changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE)),
    ).toEqual([]);
  });

  it('still compares top-level priority on MX, which carries no data', () => {
    const declared: DeclaredRecord = {
      name: '@',
      type: 'MX',
      content: 'mail.example.com',
      priority: 0,
      managed: true,
    };
    const live: LiveRecord = {
      id: 'r1',
      name: 'example.com',
      type: 'MX',
      content: 'mail.example.com',
      priority: 10,
      ttl: 1,
      comment: null,
    };
    expect(
      changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE)),
    ).toEqual(['priority']);
  });

  it('serialises SRV data deterministically regardless of key order', () => {
    const a: DeclaredRecord = {
      name: '_sip._tcp',
      type: 'SRV',
      data: { priority: 1, weight: 1, port: 443, target: 'sip.example.net' },
      managed: true,
    };
    const b: DeclaredRecord = {
      name: '_sip._tcp',
      type: 'SRV',
      data: { target: 'sip.example.net', port: 443, weight: 1, priority: 1 },
      managed: true,
    };
    expect(canonicalDeclared(a, ZONE).payload).toBe(canonicalDeclared(b, ZONE).payload);
  });

  it('defaults fields an API response leaves out', () => {
    // Cloudflare's responses are untrusted input: a record missing ttl,
    // proxied or comment canonicalises to the same defaults a
    // declaration gets.
    const live = { id: 'r1', name: 'x.example.com', type: 'TXT', content: 'hi' } as unknown as LiveRecord;
    const canonical = canonicalLive(live, ZONE);
    expect(canonical.ttl).toBe(1);
    expect(canonical.proxied).toBe(false);
    expect(canonical.comment).toBe('');
  });

  it('treats an empty data object as no data', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'TXT', content: 'hi', data: {}, managed: true };
    const canonical = canonicalDeclared(declared, ZONE);
    expect(canonical.payload).toBe('hi');
    expect(canonical.hasData).toBe(false);
  });

  it('canonicalises a record with neither content nor data to an empty payload', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'TXT', managed: true };
    expect(canonicalDeclared(declared, ZONE).payload).toBe('');
  });

  it('reports proxied and ttl changes by name', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'A', content: '192.0.2.1', proxied: false, ttl: 300, managed: true };
    const live: LiveRecord = { id: 'r1', name: 'x.example.com', type: 'A', content: '192.0.2.1', proxied: true, ttl: 1, comment: null };
    expect(changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE))).toEqual(['proxied', 'ttl']);
  });

  it('ignores the mirrored top-level priority on SVCB too', () => {
    const declared: DeclaredRecord = {
      name: '_index._agents',
      type: 'SVCB',
      data: { priority: 1, target: 'www.example.com.', params: { alpn: ['h2', 'h3'], port: 443 } },
      managed: true,
    };
    const live: LiveRecord = {
      id: 'r1',
      name: '_index._agents.example.com',
      type: 'SVCB',
      content: '1 www.example.com. alpn="h2,h3" port="443"',
      data: { priority: 1, target: 'www.example.com.', value: 'alpn="h2,h3" port="443"' },
      priority: 1,
      ttl: 1,
      comment: null,
    };
    expect(changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE))).toEqual([]);
  });

  it('compares tags, in any order, when they are declared', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'A', content: '192.0.2.1', tags: ['b:2', 'a:1'], managed: true };
    const live: LiveRecord = { id: 'r1', name: 'x.example.com', type: 'A', content: '192.0.2.1', ttl: 1, comment: null, tags: ['a:1', 'b:2'] };
    expect(changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE))).toEqual([]);
    const changed = { ...live, tags: ['a:1'] };
    expect(changedFields(canonicalDeclared(declared, ZONE), canonicalLive(changed, ZONE))).toEqual(['tags']);
  });

  it('leaves tags alone when the declaration has none', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'A', content: '192.0.2.1', managed: true };
    const live: LiveRecord = { id: 'r1', name: 'x.example.com', type: 'A', content: '192.0.2.1', ttl: 1, comment: null, tags: ['a:1'] };
    expect(changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE))).toEqual([]);
  });

  it('treats a live record with no tags field as having none', () => {
    const declared: DeclaredRecord = { name: 'x', type: 'A', content: '192.0.2.1', tags: [], managed: true };
    const live: LiveRecord = { id: 'r1', name: 'x.example.com', type: 'A', content: '192.0.2.1', ttl: 1, comment: null };
    expect(changedFields(canonicalDeclared(declared, ZONE), canonicalLive(live, ZONE))).toEqual([]);
  });
});
