import type { DnsApi, LiveRecord } from './types.ts';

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

export class CloudflareDns implements DnsApi {
  private readonly zoneId: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(zoneId: string, token: string, fetchImpl: typeof fetch = fetch) {
    this.zoneId = zoneId;
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<CloudflareEnvelope<T>> {
    const response = await this.fetchImpl(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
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

  /** Every record in the zone, following pagination. */
  async listRecords(): Promise<LiveRecord[]> {
    const all: LiveRecord[] = [];
    let page = 1;
    let totalPages = 1;
    do {
      const body = await this.request<LiveRecord[]>(
        `/zones/${this.zoneId}/dns_records?per_page=100&page=${page}`,
      );
      all.push(...body.result);
      totalPages = body.result_info?.total_pages ?? 1;
      page += 1;
    } while (page <= totalPages);
    return all;
  }

  async createRecord(body: object): Promise<LiveRecord> {
    const response = await this.request<LiveRecord>(`/zones/${this.zoneId}/dns_records`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return response.result;
  }

  async updateRecord(id: string, body: object): Promise<LiveRecord> {
    const response = await this.request<LiveRecord>(`/zones/${this.zoneId}/dns_records/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    return response.result;
  }

  async deleteRecord(id: string): Promise<void> {
    await this.request<{ id: string }>(`/zones/${this.zoneId}/dns_records/${id}`, {
      method: 'DELETE',
    });
  }
}
