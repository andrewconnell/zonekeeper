import { describe, expect, it, vi } from 'vitest';
import { CloudflareDns } from '../../src/engine/cloudflare.ts';

const ZONE = '0123456789abcdef0123456789abcdef';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const record = (id: string, name: string) => ({
  id,
  name,
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  ttl: 1,
  comment: null,
});

describe('CloudflareDns.listRecords', () => {
  it('sends the bearer token and returns records', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        success: true,
        errors: [],
        result: [record('r1', 'example.com')],
        result_info: { page: 1, total_pages: 1 },
      }),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    const records = await api.listRecords();

    expect(records).toHaveLength(1);
    expect(records[0].id).toBe('r1');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/zones/${ZONE}/dns_records`);
    expect(url).toContain('per_page=100');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('follows pagination until the last page', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          errors: [],
          result: [record('r1', 'a.example.com')],
          result_info: { page: 1, total_pages: 2 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          errors: [],
          result: [record('r2', 'b.example.com')],
          result_info: { page: 2, total_pages: 2 },
        }),
      );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    const records = await api.listRecords();

    expect(records.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('throws with the Cloudflare error message on failure', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, 403),
    );
    const api = new CloudflareDns(ZONE, 'bad', fetchImpl as unknown as typeof fetch);

    await expect(api.listRecords()).rejects.toThrow(/Authentication error/);
  });

  it('says unknown error when a failure carries no error details', async () => {
    for (const body of [{ success: false }, { success: false, errors: [] }]) {
      const fetchImpl = vi.fn(async () => jsonResponse(body, 500));
      const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);
      await expect(api.listRecords()).rejects.toThrow('Cloudflare API 500: unknown error');
    }
  });

  it('reads a single page when the response carries no result_info', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, errors: [], result: [record('r1', 'example.com')] }),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    expect(await api.listRecords()).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports the status when the body is not JSON', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    await expect(api.listRecords()).rejects.toThrow(/502/);
    await expect(api.listRecords()).rejects.not.toThrow(/SyntaxError/);
  });
});

describe('CloudflareDns writes', () => {
  it('POSTs on create', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, errors: [], result: record('new', 'x.example.com') }),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    await api.createRecord({ name: 'x.example.com', type: 'A', content: '192.0.2.1' });

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string).type).toBe('A');
  });

  it('PATCHes on update, addressing the record id', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, errors: [], result: record('r1', 'x.example.com') }),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    await api.updateRecord('r1', { name: 'x.example.com', type: 'A', content: '192.0.2.2' });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/dns_records/r1');
    expect(init.method).toBe('PATCH');
  });

  it('DELETEs on delete', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, errors: [], result: { id: 'r1' } }),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);

    await api.deleteRecord('r1');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/dns_records/r1');
    expect(init.method).toBe('DELETE');
  });
});

describe('CloudflareDns.dnssecStatus', () => {
  it("GETs the zone's DNSSEC details and returns the status", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: true, errors: [], result: { status: 'active' } }));
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);
    expect(await api.dnssecStatus()).toBe('active');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(new RegExp(`/zones/${ZONE}/dnssec$`));
    expect(init.method).toBeUndefined();
  });

  it('reports unreadable when the token may not read DNSSEC, rather than failing the plan', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: false, errors: [{ code: 9109, message: 'Unauthorized to access requested resource' }] }, 403),
    );
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);
    expect(await api.dnssecStatus()).toBe('unreadable');
  });

  it('still fails on any other error', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: false, errors: [{ code: 1000, message: 'boom' }] }, 500));
    const api = new CloudflareDns(ZONE, 'tok', fetchImpl as unknown as typeof fetch);
    await expect(api.dnssecStatus()).rejects.toThrow('Cloudflare API 500: 1000: boom');
  });
});

describe('CloudflareDns token', () => {
  it('refuses a token a header cannot carry, without printing it', async () => {
    const fetchImpl = vi.fn();
    const api = new CloudflareDns(ZONE, 'sec ret\nvalue', fetchImpl as unknown as typeof fetch);

    const error = (await api.listRecords().catch((e: unknown) => e)) as Error;

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(
      'the Cloudflare API token is malformed: it holds a space, line break or other character a token cannot contain',
    );
    expect(error.message).not.toContain('sec');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts a token with a trailing line break, as a paste leaves it', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, errors: [], result: [], result_info: { page: 1, total_pages: 1 } }),
    );
    const api = new CloudflareDns(ZONE, 'tok\n', fetchImpl as unknown as typeof fetch);

    await api.listRecords();

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });
});
