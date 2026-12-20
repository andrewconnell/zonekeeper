import { describe, expect, it } from 'vitest';
import type { ZoneFile } from '../../src/engine/types.ts';
import { validateZone } from '../../src/engine/validate.ts';
import { schemaComment, writeZone } from '../../src/engine/write-zone.ts';
import { parseZoneText } from '../../src/engine/zone-file.ts';

const hostile: ZoneFile = {
  zone: 'example.com',
  zoneId: '0123456789abcdef0123456789abcdef',
  credential: 'default',
  checks: { mail: 'present' },
  records: [
    { name: '@', type: 'MX', content: 'mail.example.net', priority: 10, ttl: 1, managed: false, protected: 'delivers mail for the domain' },
    { name: '*', type: 'A', content: '192.0.2.1', proxied: true, ttl: 1, managed: false, protected: 'imported, not yet reviewed' },
    { name: '*.dev', type: 'CNAME', content: 'example.net', proxied: false, ttl: 3600, comment: 'trailing space ', tags: ['team:web', 'env:dev'], managed: false, protected: 'imported, not yet reviewed' },
    { name: '@', type: 'TXT', content: '"quoted" "two"', ttl: 1, managed: false, protected: 'imported, not yet reviewed' },
    { name: 'a', type: 'TXT', content: 'back\\slash', ttl: 1, managed: false, protected: 'x' },
    { name: 'b', type: 'TXT', content: 'a # not a comment', ttl: 1, managed: false, protected: 'x' },
    { name: 'c', type: 'TXT', content: 'key: value', ttl: 1, managed: false, protected: 'x' },
    { name: 'd', type: 'TXT', content: '- dash', ttl: 1, managed: false, protected: 'x' },
    { name: '_mcp._agents', type: 'SVCB', data: { priority: 1, target: '.', params: { alpn: ['h2', 'h3'], port: 443 } }, ttl: 1, managed: false, protected: 'x' },
  ],
};

describe('writeZone', () => {
  const text = writeZone(hostile, '0.9.0');

  it('starts with the schema comment for the release line that wrote it', () => {
    expect(text.startsWith(`# ${schemaComment('0.9.0')}\n`)).toBe(true);
    expect(schemaComment('0.9.0')).toBe(
      'yaml-language-server: $schema=https://raw.githubusercontent.com/andrewconnell/zonekeeper/v0/schema/zone.schema.json',
    );
  });

  it('points the schema comment at the floating major tag of the version', () => {
    expect(schemaComment('1.0.0')).toContain('/zonekeeper/v1/schema/');
    expect(schemaComment('12.3.4-rc.1')).toContain('/zonekeeper/v12/schema/');
  });

  it('writes top-level keys in a fixed order', () => {
    const keys = text.split('\n').filter((line) => /^[a-zA-Z]/.test(line)).map((line) => line.split(':')[0]);
    expect(keys).toEqual(['zone', 'zoneId', 'credential', 'checks', 'records']);
  });

  it('writes record keys in a fixed order, whatever order they came in', () => {
    const shuffled: ZoneFile = {
      ...hostile,
      records: [{ protected: 'x', managed: false, tags: ['a:b'], comment: 'c', ttl: 1, proxied: true, content: '192.0.2.1', type: 'A', name: 'www' }],
    };
    const lines = writeZone(shuffled, '0.9.0').split('\n');
    const keys = lines.slice(lines.indexOf('records:') + 1).filter((l) => /^ {2}[- ] {1,2}\w/.test(l)).map((l) => l.trim().replace(/^- /, '').split(':')[0]);
    expect(keys).toEqual(['name', 'type', 'content', 'proxied', 'ttl', 'comment', 'tags', 'managed', 'protected']);
  });

  it('separates records with exactly one blank line', () => {
    expect(text.match(/\n\n {2}- name:/g)).toHaveLength(hostile.records.length - 1);
    expect(text).not.toMatch(/\n\n\n/);
    expect(text).not.toMatch(/records:\n\n/);
  });

  it('omits keys that are undefined', () => {
    const lean: ZoneFile = { zone: 'example.com', credential: 'default', records: [{ name: 'www', type: 'A', content: '192.0.2.1', comment: undefined, managed: true }] };
    expect(writeZone(lean, '0.9.0')).not.toMatch(/zoneId|checks|comment/);
  });

  it('reads back to exactly the same values, and validates', () => {
    const result = parseZoneText(text, 'example.com.yaml');
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.zone.data).toEqual(hostile);
    expect(validateZone(result.zone)).toEqual([]);
  });
});
