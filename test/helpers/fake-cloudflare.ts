import type { LiveRecord } from '../../src/engine/types.ts';

export interface FakeZone {
  id: string;
  name: string;
  records: LiveRecord[];
  /** DNSSEC status; 'active' when omitted. */
  dnssec?: string;
}

export interface FakeCall {
  method: string;
  path: string;
  token: string;
}

/**
 * An in-memory Cloudflare API covering the calls Zonekeeper makes: zone
 * lookup by id and by name, DNSSEC status, and DNS record list, create, update and
 * delete. An update is a PATCH: the fields sent replace the stored ones
 * and every other field is kept, as Cloudflare does. Any other write
 * method answers 405. `failWrites` makes every write answer with a 500.
 */
export function fakeCloudflare(zones: FakeZone[], options: { failWrites?: boolean } = {}) {
  const calls: FakeCall[] = [];
  let next = 1000;
  const ok = (result: unknown, extra: object = {}) =>
    new Response(JSON.stringify({ success: true, errors: [], result, ...extra }));
  const fail = (status: number, message: string) =>
    new Response(JSON.stringify({ success: false, errors: [{ code: status, message }] }), { status });

  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/client/v4', '');
    const method = init.method ?? 'GET';
    const token = String((init.headers as Record<string, string>).Authorization).replace('Bearer ', '');
    calls.push({ method, path: `${path}${url.search}`, token });

    if (path === '/zones' && method === 'GET') {
      return ok(zones.filter((z) => z.name === url.searchParams.get('name')).map(({ id, name }) => ({ id, name })));
    }
    const zoneMatch = path.match(/^\/zones\/([^/]+)$/);
    if (zoneMatch) {
      const zone = zones.find((z) => z.id === zoneMatch[1]);
      return zone ? ok({ id: zone.id, name: zone.name }) : fail(404, 'Invalid zone identifier');
    }
    const dnssecMatch = path.match(/^\/zones\/([^/]+)\/dnssec$/);
    if (dnssecMatch && method === 'GET') {
      const zone = zones.find((z) => z.id === dnssecMatch[1]);
      return zone ? ok({ status: zone.dnssec ?? 'active' }) : fail(404, 'Invalid zone identifier');
    }
    const recordsMatch = path.match(/^\/zones\/([^/]+)\/dns_records(?:\/([^/]+))?$/);
    const zone = zones.find((z) => z.id === recordsMatch?.[1]);
    if (!recordsMatch || !zone) return fail(404, 'not found');
    if (method === 'GET') return ok(zone.records, { result_info: { page: 1, total_pages: 1 } });
    if (options.failWrites) return fail(500, 'write refused');
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const record = (id: string): LiveRecord => ({
      id,
      name: String(body.name),
      type: body.type as LiveRecord['type'],
      content: String(body.content ?? ''),
      proxied: body.proxied as boolean | undefined,
      ttl: Number(body.ttl),
      comment: (body.comment as string) || null,
      ...(body.tags ? { tags: body.tags as string[] } : {}),
    });
    if (method === 'POST') {
      const created = record(`r${next++}`);
      zone.records.push(created);
      return ok(created);
    }
    const id = recordsMatch[2]!;
    if (method === 'PATCH') {
      const current = zone.records.find((r) => r.id === id);
      if (!current) return fail(404, 'Record does not exist');
      const updated: LiveRecord = { ...current, ...(body as Partial<LiveRecord>), id };
      zone.records = zone.records.map((r) => (r.id === id ? updated : r));
      return ok(updated);
    }
    if (method !== 'DELETE') return fail(405, `method ${method} not allowed`);
    zone.records = zone.records.filter((r) => r.id !== id);
    return ok({ id });
  };

  return { fetch: fetchImpl as unknown as typeof fetch, calls, zones };
}
