import type { LiveRecord } from '../../../src/engine/types.ts';

/**
 * DNS-AID `_agents` records as the Cloudflare DNS API returns them.
 *
 * Taken from a production zone whose records cf-dns manages and verifies
 * against the API verbatim (its drift check compares `data.value` as a
 * string), so `data` is exactly what Cloudflare returns. Names are
 * replaced with example.com. The published wire value of these records,
 * read over DNS-over-HTTPS with DNSSEC validation on 2026-12-12, is
 * `1 www.example.com. alpn="h2,h3" port=443`: the escaped quotes exist
 * only in the API's representation.
 */
export const AGENTS_API_VALUE = 'alpn="\\"h2,h3\\"" port="443"';

export const agentsRecords: LiveRecord[] = ['_index._agents', '_mcp._agents'].map((name, index) => ({
  id: `agents${index}`,
  name: `${name}.example.com`,
  type: 'SVCB',
  content: '',
  data: { priority: 1, target: 'www.example.com.', value: AGENTS_API_VALUE },
  priority: 1,
  proxied: false,
  ttl: 1,
  comment: null,
}));
