import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadZoneFile, parseZoneText, type LoadedZone } from '../../src/engine/zone-file.ts';

const fixture = (name: string) => join(import.meta.dirname, '..', 'fixtures', name);

function load(name: string): LoadedZone {
  const result = loadZoneFile(fixture(name));
  if (!result.ok) throw new Error(`expected ${name} to parse`);
  return result.zone;
}

describe('loadZoneFile', () => {
  it('parses a valid zone file', () => {
    const zone = load('valid-zone.yaml');
    const data = zone.data as { zone: string; records: unknown[] };
    expect(zone.file).toBe(fixture('valid-zone.yaml'));
    expect(data.zone).toBe('example.com');
    expect(data.records).toHaveLength(5);
  });

  it('throws a useful error when the file is missing', () => {
    expect(() => loadZoneFile(fixture('nope.yaml'))).toThrow(/nope\.yaml/);
  });

  it('reports a YAML syntax error with its line and column, not a stack trace', () => {
    const result = loadZoneFile(fixture('bad-yaml.yaml'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]).toEqual({
      file: fixture('bad-yaml.yaml'),
      line: 5,
      column: 11,
      message: 'Nested mappings are not allowed in compact mappings',
    });
  });
});

describe('LoadedZone.locate', () => {
  const zone = load('invalid-zone.yaml');

  it('finds a scalar value', () => {
    expect(zone.locate(['zoneId'])).toEqual({ line: 2, column: 9 });
  });

  it('finds a record by index', () => {
    expect(zone.locate(['records', 1])).toEqual({ line: 9, column: 5 });
  });

  it('falls back to the nearest existing ancestor for a missing key', () => {
    expect(zone.locate(['records', 0, 'priority'])).toEqual({ line: 4, column: 5 });
  });

  it('falls back to the document for a path that does not exist at all', () => {
    expect(zone.locate(['nope', 3])).toEqual({ line: 1, column: 1 });
  });

  it('locates a key itself when asked for the key', () => {
    expect(zone.locate(['records', 2, 'proxied'], { key: true })).toEqual({ line: 17, column: 5 });
  });

  it('falls back to the value search when the key is not there', () => {
    expect(zone.locate(['records', 2, 'nope'], { key: true })).toEqual({ line: 14, column: 5 });
  });

  it('locates a top-level key', () => {
    expect(zone.locate(['zoneId'], { key: true })).toEqual({ line: 2, column: 1 });
  });

  it('falls back to the value search when the parent is a list', () => {
    expect(zone.locate(['records', 1], { key: true })).toEqual({ line: 9, column: 5 });
  });
});

describe('parseZoneText', () => {
  it('parses text and names the file it came from', () => {
    const result = parseZoneText('zone: example.com\n', 'x.yaml');
    if (!result.ok) throw new Error('expected text to parse');
    expect(result.zone.file).toBe('x.yaml');
    expect((result.zone.data as { zone: string }).zone).toBe('example.com');
  });

  it('reports a syntax error against the named file', () => {
    const result = parseZoneText('zone: [example.com\n', 'x.yaml');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.file).toBe('x.yaml');
  });
});
