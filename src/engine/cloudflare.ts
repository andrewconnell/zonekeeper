import type { DnsApi, LiveRecord, ZoneFile } from './types.ts';

// The only module that talks to Cloudflare (test/engine/boundary.test.ts
// holds the line), so a second provider stays possible later.

const API_BASE = 'https://api.cloudflare.com/client/v4';

interface CloudflareError {
  code: number;
  message: string;
}

interface CloudflareEnvelope<T> {
  success: boolean;
  errors?: CloudflareError[];
  result: T;
  result_info?: { page: number; total_pages: number };
}

async function request<T>(
  token: string,
  fetchImpl: typeof fetch,
  path: string,
  init: RequestInit = {},
): Promise<CloudflareEnvelope<T>> {
  // A paste can leave a trailing line break: drop it. Anything else
  // outside visible ASCII makes fetch throw an error that quotes the
  // whole header, token included, so refuse first and never echo it.
  const bearer = token.trim();
  if (!/^[\x21-\x7e]+$/.test(bearer)) {
    throw new Error(
      'the Cloudflare API token is malformed: it holds a space, line break or other character a token cannot contain',
    );
  }
  const response = await fetchImpl(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
    },
  });

  // Cloudflare returns HTML for some gateway failures (502/503/524), so
  // parse defensively: a SyntaxError here would hide the status the
  // operator needs.
  const raw = await response.text();
  let body: CloudflareEnvelope<T>;
  try {
    body = JSON.parse(raw) as CloudflareEnvelope<T>;
  } catch {
    throw new Error(`Cloudflare API ${response.status}: non-JSON response: ${raw.slice(0, 200)}`);
  }

  if (!body.success) {
    const detail = (body.errors ?? []).map((e) => `${e.code}: ${e.message}`).join('; ');
    throw new Error(`Cloudflare API ${response.status}: ${detail || 'unknown error'}`);
  }
  return body;
}

interface ZoneSummary {
  id: string;
  name: string;
}

/**
 * The zone's ID. With a pin, read the zone by ID and fail when Cloudflare
 * calls it something else (a wrong ID, or a token reaching the wrong
 * account). Without one, look it up by name and fail unless exactly one
 * zone matches.
 */
export async function resolveZoneId(
  zone: string,
  pinned: string | undefined,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (pinned !== undefined) {
    const { result } = await request<ZoneSummary>(token, fetchImpl, `/zones/${pinned}`);
    if (result.name !== zone) {
      throw new Error(
        `zoneId ${pinned} is ${result.name} in Cloudflare, not ${zone}: check the pin, and that the token reaches the right account`,
      );
    }
    return pinned;
  }
  const { result } = await request<ZoneSummary[]>(
    token,
    fetchImpl,
    `/zones?name=${encodeURIComponent(zone)}`,
  );
  const matches = result.filter((candidate) => candidate.name === zone);
  if (matches.length === 0) {
    throw new Error(
      `Cloudflare has no zone ${zone} that this token can read: check the zone name and the token's zone resources`,
    );
  }
  if (matches.length > 1) {
    throw new Error(`this token can read ${matches.length} zones named ${zone}: pin the one you mean with zoneId`);
  }
  return matches[0]!.id;
}

export class CloudflareDns implements DnsApi {
  private readonly zoneId: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(zoneId: string, token: string, fetchImpl: typeof fetch = fetch) {
    this.zoneId = zoneId;
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  /** Every record in the zone, following pagination. */
  async listRecords(): Promise<LiveRecord[]> {
    const all: LiveRecord[] = [];
    let page = 1;
    let totalPages = 1;
    do {
      const body = await request<LiveRecord[]>(
        this.token,
        this.fetchImpl,
        `/zones/${this.zoneId}/dns_records?per_page=100&page=${page}`,
      );
      all.push(...body.result);
      totalPages = body.result_info?.total_pages ?? 1;
      page += 1;
    } while (page <= totalPages);
    return all;
  }

  async createRecord(body: object): Promise<LiveRecord> {
    const response = await request<LiveRecord>(this.token, this.fetchImpl, `/zones/${this.zoneId}/dns_records`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return response.result;
  }

  async updateRecord(id: string, body: object): Promise<LiveRecord> {
    const response = await request<LiveRecord>(this.token, this.fetchImpl, `/zones/${this.zoneId}/dns_records/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return response.result;
  }

  /**
   * The zone's DNSSEC status (`active`, `pending`, `disabled`, ...). A
   * token that may not read it gets `unreadable`, so the plan still runs
   * and says so; any other failure throws.
   */
  async dnssecStatus(): Promise<string> {
    try {
      const { result } = await request<{ status: string }>(this.token, this.fetchImpl, `/zones/${this.zoneId}/dnssec`);
      return result.status;
    } catch (error) {
      if ((error as Error).message.startsWith('Cloudflare API 403:')) return 'unreadable';
      throw error;
    }
  }

  async deleteRecord(id: string): Promise<void> {
    await request<{ id: string }>(this.token, this.fetchImpl, `/zones/${this.zoneId}/dns_records/${id}`, {
      method: 'DELETE',
    });
  }
}

/** A client for a zone file's zone: its id resolved (or its pin checked) first. */
export async function connectZone(zone: ZoneFile, token: string, fetchImpl: typeof fetch = fetch): Promise<CloudflareDns> {
  const id = await resolveZoneId(zone.zone, zone.zoneId, token, fetchImpl);
  return new CloudflareDns(id, token, fetchImpl);
}
