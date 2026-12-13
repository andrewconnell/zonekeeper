import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateSchema, validateZone } from '../../src/engine/validate.ts';
import { loadZoneFile, type LoadedZone } from '../../src/engine/zone-file.ts';

const fixture = (name: string) => join(import.meta.dirname, '..', 'fixtures', name);
const ZONE_ID = '0123456789abcdef0123456789abcdef';

function load(name: string): LoadedZone {
  const result = loadZoneFile(fixture(name));
  if (!result.ok) throw new Error(`expected ${name} to parse`);
  return result.zone;
}

const messages = (data: unknown) => validateSchema(data).map((p) => p.message);

describe('validateSchema', () => {
  it('accepts the valid fixture', () => {
    expect(validateSchema(load('valid-zone.yaml').data)).toEqual([]);
  });

  it('rejects a malformed zoneId', () => {
    expect(messages(load('invalid-zone.yaml').data).join('\n')).toMatch(/zoneId/);
  });

  it('rejects an MX record with no priority', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID, credential: 'personal',
      records: [{ name: '@', type: 'MX', content: 'mail.example.com', managed: true }],
    });
    expect(errors).toEqual(["records[0]: must have required property 'priority'"]);
  });

  it('rejects an unmanaged record with no protected reason, without if/then noise', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID, credential: 'personal',
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: false }],
    });
    expect(errors).toEqual(["records[0]: must have required property 'protected'"]);
  });

  it('accepts structured params on SVCB and HTTPS', () => {
    const params = {
      mandatory: ['alpn'], alpn: ['h2', 'h3'], 'no-default-alpn': true, port: 443,
      ipv4hint: ['192.0.2.1'], ipv6hint: ['2001:db8::1'], ech: 'AEn+DQ==', key65000: 'raw',
    };
    for (const type of ['SVCB', 'HTTPS']) {
      expect(messages({
        zone: 'example.com', credential: 'personal',
        records: [{ name: '_index._agents', type, data: { priority: 1, target: 'www.example.com.', params }, managed: true }],
      })).toEqual([]);
    }
  });

  it('rejects an unknown SvcParam, a bad port and a value string on SVCB', () => {
    const errors = messages({
      zone: 'example.com', credential: 'personal',
      records: [
        { name: 'a', type: 'SVCB', data: { priority: 1, target: '.', params: { alpns: ['h2'] } }, managed: true },
        { name: 'b', type: 'SVCB', data: { priority: 1, target: '.', params: { port: '443' } }, managed: true },
        { name: 'c', type: 'SVCB', data: { priority: 1, target: '.', value: 'port="443"' }, managed: true },
        { name: 'd', type: 'SVCB', data: { priority: 1, target: '.', params: { key3: '443' } }, managed: true },
      ],
    });
    expect(errors).toEqual([
      "records[0].data.params: must NOT have additional properties ('alpns')",
      'records[1].data.params.port: must be integer',
      "records[2].data: must NOT have additional properties ('value')",
      "records[3].data.params: must NOT have additional properties ('key3')",
    ]);
  });

  it('rejects params on a record that is not SVCB or HTTPS, saying why', () => {
    const errors = messages({
      zone: 'example.com', credential: 'personal',
      records: [{ name: '_sip._tcp', type: 'SRV', data: { priority: 1, weight: 1, port: 5060, target: 'sip.example.com', params: { port: 1 } }, managed: true }],
    });
    expect(errors).toEqual(['records[0]: data.params is valid only on SVCB and HTTPS records']);
  });

  it('rejects proxied on a TXT record, saying why', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID, credential: 'personal',
      records: [{ name: 'x', type: 'TXT', content: 'hi', proxied: true, managed: true }],
    });
    expect(errors).toEqual(['records[0]: proxied is valid only on A, AAAA and CNAME records']);
  });

  it('rejects a protected reason on a managed record, saying why', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID, credential: 'personal',
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: true, protected: 'why?' }],
    });
    expect(errors).toEqual(['records[0]: a managed record must not carry a protected reason']);
  });

  it('rejects state: absent on a protected record', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID, credential: 'personal',
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: false, protected: 'mail', state: 'absent' }],
    });
    expect(errors).toEqual(['records[0]: state: absent is valid only on a managed record']);
  });

  it('names an unknown key and points at the key', () => {
    const [problem] = validateSchema({
      zone: 'example.com',
      zoneId: ZONE_ID, credential: 'personal',
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: true, colour: 'red' }],
    });
    expect(problem).toEqual({
      path: ['records', 0, 'colour'],
      atKey: true,
      message: "records[0]: must NOT have additional properties ('colour')",
    });
  });

  it('reports the root for a document that is not a mapping', () => {
    expect(validateSchema(null)).toEqual([{ path: [], message: '(root): must be object' }]);
  });

  it('unescapes JSON Pointer segments in paths', () => {
    const [problem] = validateSchema({ zone: 'example.com', zoneId: ZONE_ID, credential: 'personal', records: [], 'a/b~c': 1 });
    expect(problem?.path).toEqual(['a/b~c']);
  });
});

describe('validateZone', () => {
  it('returns nothing for a valid file', () => {
    expect(validateZone(load('valid-zone.yaml'))).toEqual([]);
  });

  it('gives each schema error the file, line and column of what it is about', () => {
    const diagnostics = validateZone(load('invalid-zone.yaml'));
    const file = fixture('invalid-zone.yaml');
    expect(diagnostics).toContainEqual({
      file,
      line: 2,
      column: 9,
      message: 'zoneId: must match pattern "^[0-9a-f]{32}$"',
    });
    expect(diagnostics).toContainEqual({
      file,
      line: 4,
      column: 5,
      message: "records[0]: must have required property 'priority'",
    });
  });

  it('runs the zone invariants once the schema passes, located the same way', () => {
    const zone = load('valid-zone.yaml');
    const data = zone.data as { records: { name: string }[] };
    data.records[1]!.name = 'WWW';
    const diagnostics = validateZone(zone);
    expect(diagnostics).toEqual([
      expect.objectContaining({ line: 11, column: 11, message: expect.stringMatching(/lowercase/) }),
    ]);
  });

  it('puts an unknown key on its own line, even when its value is a block', () => {
    const diagnostics = validateZone(load('unknown-key.yaml'));
    expect(diagnostics).toEqual([
      expect.objectContaining({ line: 8, column: 5, message: "records[0]: must NOT have additional properties ('extra')" }),
    ]);
  });

  it('sorts diagnostics by line', () => {
    const diagnostics = validateZone(load('invalid-zone.yaml'));
    const lines = diagnostics.map((d) => d.line);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
  });

  it('orders two problems on one line by column, keeping both', () => {
    const zone = load('valid-zone.yaml');
    const data = zone.data as { records: Record<string, unknown>[] };
    data.records[1] = { name: 'www', type: 'A', content: ' ', managed: false, protected: ' ' };
    const messages = validateZone(zone).map((d) => d.message);
    expect(messages).toEqual([
      'A www: protected reason must not be empty',
      'A www: content must not be empty',
    ]);
  });
});

describe('validateSchema nested paths', () => {
  it('names a nested key with a dot', () => {
    expect(messages({ zone: 'example.com', zoneId: ZONE_ID, credential: 'personal', records: [{ name: 'x', type: 'SRV', data: {}, managed: true }] }))
      .toEqual(['records[0].data: must NOT have fewer than 1 properties']);
  });

});

describe('validateSchema zone-level keys', () => {
  const base = { zone: 'example.com', credential: 'personal', records: [{ name: 'x', type: 'A', content: '192.0.2.1', managed: true }] };

  it('accepts a zone with no zoneId pin', () => {
    expect(messages(base)).toEqual([]);
  });

  it('requires a credential', () => {
    const { credential: _, ...rest } = base;
    expect(messages(rest)).toEqual(["(root): must have required property 'credential'"]);
  });

  it('rejects a credential name that cannot become an environment variable name', () => {
    expect(messages({ ...base, credential: 'Personal_1' })).toEqual([
      'credential: must match pattern "^[a-z][a-z0-9-]*$"',
    ]);
  });

  it('accepts checks.mail present and none, and nothing else', () => {
    expect(messages({ ...base, checks: { mail: 'present' } })).toEqual([]);
    expect(messages({ ...base, checks: { mail: 'none' } })).toEqual([]);
    expect(messages({ ...base, checks: { mail: 'maybe' } })).toEqual([
      'checks.mail: must be equal to one of the allowed values',
    ]);
  });

  it('accepts tags as name:value strings', () => {
    const records = [{ ...base.records[0], tags: ['owner:web', 'env:prod'] }];
    expect(messages({ ...base, records })).toEqual([]);
    expect(messages({ ...base, records: [{ ...base.records[0], tags: ['nocolon'] }] })).toEqual([
      'records[0].tags[0]: must match pattern "^[^:\\s]+:.*$"',
    ]);
  });

  it('accepts DS, with data', () => {
    const ds = { name: 'sub', type: 'DS', data: { key_tag: 2371, algorithm: 13, digest_type: 2, digest: 'abc' }, managed: true };
    expect(messages({ ...base, records: [ds] })).toEqual([]);
    expect(messages({ ...base, records: [{ name: 'sub', type: 'DS', content: 'x', managed: true }] })).toContain(
      "records[0]: must have required property 'data'",
    );
  });
});
