import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadZones } from '../../src/engine/zones.ts';

const dir = (name: string) => join(import.meta.dirname, '..', 'fixtures', name);

describe('loadZones', () => {
  it('loads every zone file in the folder, sorted by name', () => {
    const { zones, diagnostics, errors } = loadZones(dir('zones'));
    expect(errors).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(zones.map((z) => z.zone.zone)).toEqual(['example.com', 'example.net']);
    expect(zones[1]?.loaded.file).toBe(join(dir('zones'), 'example.net.yaml'));
  });

  it('loads only the named zones, in the order named', () => {
    const { zones } = loadZones(dir('zones'), ['example.net']);
    expect(zones.map((z) => z.zone.zone)).toEqual(['example.net']);
  });

  it('reports a named zone that has no file, with where it looked', () => {
    const { zones, errors } = loadZones(dir('zones'), ['example.org']);
    expect(zones).toEqual([]);
    expect(errors).toEqual([`no zone file for example.org: expected ${join(dir('zones'), 'example.org.yaml')}`]);
  });

  it('fails a file whose zone does not match its name, at the zone key', () => {
    const { zones, diagnostics } = loadZones(dir('zones-mixed'), ['example.org']);
    expect(zones).toEqual([]);
    expect(diagnostics).toEqual([
      {
        file: join(dir('zones-mixed'), 'example.org.yaml'),
        line: 1,
        column: 7,
        message: 'zone: example.com does not match the file name; expected example.org',
      },
    ]);
  });

  it('keeps the valid zones apart from the invalid ones and ignores other files', () => {
    const { zones, diagnostics } = loadZones(dir('zones-mixed'));
    expect(zones).toEqual([]);
    expect(diagnostics.map((d) => d.file.split('/').at(-1))).toEqual(['example.edu.yaml', 'example.org.yaml']);
  });

  it('passes YAML syntax errors through as diagnostics', () => {
    const { diagnostics } = loadZones(dir('.'), ['bad-yaml']);
    expect(diagnostics[0]?.message).toBe('Nested mappings are not allowed in compact mappings');
  });

  it('reports a missing folder', () => {
    const { errors } = loadZones(dir('nope'));
    expect(errors).toEqual([`no zones folder at ${dir('nope')}`]);
  });

  it('reports a folder with no zone files', () => {
    const { errors } = loadZones(dir('zones-empty'));
    expect(errors).toEqual([`no zone files (*.yaml) in ${dir('zones-empty')}`]);
  });

  it('reports an unreadable zone file instead of throwing', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zonekeeper-'));
    symlinkSync(join(tmp, 'missing.yaml'), join(tmp, 'example.com.yaml'));
    const { zones, errors } = loadZones(tmp);
    expect(zones).toEqual([]);
    expect(errors).toEqual([`cannot read zone file at ${join(tmp, 'example.com.yaml')}`]);
  });

  it('follows a symlinked zone file', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zonekeeper-'));
    symlinkSync(join(dir('zones'), 'example.net.yaml'), join(tmp, 'example.net.yaml'));
    expect(loadZones(tmp).zones.map((z) => z.zone.zone)).toEqual(['example.net']);
  });

  it('loads a zone named twice once', () => {
    expect(loadZones(dir('zones'), ['example.net', 'example.net']).zones).toHaveLength(1);
  });
});
