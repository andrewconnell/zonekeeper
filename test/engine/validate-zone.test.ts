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
      zoneId: ZONE_ID,
      records: [{ name: '@', type: 'MX', content: 'mail.example.com', managed: true }],
    });
    expect(errors).toEqual(["records[0]: must have required property 'priority'"]);
  });

  it('rejects an unmanaged record with no protected reason, without if/then noise', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID,
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: false }],
    });
    expect(errors).toEqual(["records[0]: must have required property 'protected'"]);
  });

  it('rejects proxied on a TXT record, saying why', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID,
      records: [{ name: 'x', type: 'TXT', content: 'hi', proxied: true, managed: true }],
    });
    expect(errors).toEqual(['records[0]: proxied is valid only on A, AAAA and CNAME records']);
  });

  it('rejects a protected reason on a managed record, saying why', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID,
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: true, protected: 'why?' }],
    });
    expect(errors).toEqual(['records[0]: a managed record must not carry a protected reason']);
  });

  it('rejects state: absent on a protected record', () => {
    const errors = messages({
      zone: 'example.com',
      zoneId: ZONE_ID,
      records: [{ name: 'x', type: 'A', content: '192.0.2.2', managed: false, protected: 'mail', state: 'absent' }],
    });
    expect(errors).toEqual(['records[0]: state: absent is valid only on a managed record']);
  });

  it('names an unknown key and points at the key', () => {
    const [problem] = validateSchema({
      zone: 'example.com',
      zoneId: ZONE_ID,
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
    const [problem] = validateSchema({ zone: 'example.com', zoneId: ZONE_ID, records: [], 'a/b~c': 1 });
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
    expect(messages({ zone: 'example.com', zoneId: ZONE_ID, records: [{ name: 'x', type: 'SRV', data: {}, managed: true }] }))
      .toEqual(['records[0].data: must NOT have fewer than 1 properties']);
  });
});
