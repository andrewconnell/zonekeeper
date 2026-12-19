import { describe, expect, it, vi } from 'vitest';
import { resolveZoneId } from '../../src/engine/cloudflare.ts';

const ID = '0123456789abcdef0123456789abcdef';

function respond(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

const urlOf = (fetchImpl: ReturnType<typeof vi.fn>) =>
  (fetchImpl.mock.calls[0] as unknown as [string])[0];

describe('resolveZoneId with a pinned zoneId', () => {
  it('reads the zone by id and returns the id when the name matches', async () => {
    const fetchImpl = respond({ success: true, result: { id: ID, name: 'example.com' } });
    expect(await resolveZoneId('example.com', ID, 'tok', fetchImpl as unknown as typeof fetch)).toBe(ID);
    expect(urlOf(fetchImpl)).toMatch(new RegExp(`/zones/${ID}$`));
  });

  it('fails when the pinned id is another zone', async () => {
    const fetchImpl = respond({ success: true, result: { id: ID, name: 'example.net' } });
    await expect(resolveZoneId('example.com', ID, 'tok', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      `zoneId ${ID} is example.net in Cloudflare, not example.com: check the pin, and that the token reaches the right account`,
    );
  });
});

describe('resolveZoneId by name', () => {
  it('looks the zone up by name and returns its id', async () => {
    const fetchImpl = respond({ success: true, result: [{ id: ID, name: 'example.com' }] });
    expect(await resolveZoneId('example.com', undefined, 'tok', fetchImpl as unknown as typeof fetch)).toBe(ID);
    expect(urlOf(fetchImpl)).toMatch(/\/zones\?name=example\.com$/);
  });

  it('fails when the token sees no zone of that name', async () => {
    const fetchImpl = respond({ success: true, result: [] });
    await expect(resolveZoneId('example.com', undefined, 'tok', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'Cloudflare has no zone example.com that this token can read: check the zone name and the token\'s zone resources',
    );
  });

  it('refuses to pick when several zones share the name', async () => {
    const fetchImpl = respond({
      success: true,
      result: [{ id: ID, name: 'example.com' }, { id: 'f'.repeat(32), name: 'example.com' }],
    });
    await expect(resolveZoneId('example.com', undefined, 'tok', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'this token can read 2 zones named example.com: pin the one you mean with zoneId',
    );
  });

  it('ignores results whose name is not an exact match', async () => {
    const fetchImpl = respond({ success: true, result: [{ id: ID, name: 'www.example.com' }] });
    await expect(resolveZoneId('example.com', undefined, 'tok', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      /has no zone example\.com/,
    );
  });

  it('passes Cloudflare errors through', async () => {
    const fetchImpl = respond({ success: false, errors: [{ code: 9109, message: 'Invalid access token' }] }, 403);
    await expect(resolveZoneId('example.com', undefined, 'bad', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      'Cloudflare API 403: 9109: Invalid access token',
    );
  });

  it('uses the global fetch by default', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ success: true, result: [{ id: ID, name: 'example.com' }] })),
    );
    try {
      expect(await resolveZoneId('example.com', undefined, 'tok')).toBe(ID);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('connectZone', () => {
  it('resolves the zone and returns a client for it with the token', async () => {
    const { connectZone } = await import('../../src/engine/cloudflare.ts');
    const { fakeCloudflare } = await import('../helpers/fake-cloudflare.ts');
    const cf = fakeCloudflare([{ id: ID, name: 'example.com', records: [] }]);
    const api = await connectZone({ zone: 'example.com', credential: 'default', records: [] }, 'tok', cf.fetch);
    expect(await api.listRecords()).toEqual([]);
    expect(cf.calls.map((c) => [c.path, c.token])).toEqual([
      ['/zones?name=example.com', 'tok'],
      [`/zones/${ID}/dns_records?per_page=100&page=1`, 'tok'],
    ]);
  });
});
