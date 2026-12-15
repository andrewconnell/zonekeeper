import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { promoteText } from '../../src/engine/promote.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', 'fixtures', 'promote', name), 'utf8');
const before = fixture('before.yaml');
const ZONE = 'example.com';

describe('promoteText', () => {
  it('with no selectors, flips only generic records and changes nothing else', () => {
    const result = promoteText(before, ZONE, {});
    expect(result.text).toBe(fixture('after.yaml'));
    expect(result.flipped).toEqual([
      { label: 'A @', value: '192.0.2.1' },
      { label: 'TXT @', value: 'hello world' },
      { label: 'CNAME www', value: 'example.net' },
    ]);
  });

  it('moves a comment above protected onto managed', () => {
    const { text, flipped } = promoteText(before, ZONE, { type: 'MX' });
    expect(flipped).toEqual([{ label: 'MX @', value: 'mail.example.net' }]);
    expect(text).toContain('    ttl: 1\n    # the mail provider owns this\n    managed: true\n\n');
    expect(text).not.toContain('delivers mail for the domain');
  });

  it('matches types in any case, whatever the reason', () => {
    const { flipped } = promoteText(before, ZONE, { type: 'txt' });
    expect(flipped.map((f) => f.label)).toEqual(['TXT @', 'TXT _dmarc']);
  });

  it.each(['@', 'example.com', 'EXAMPLE.com'])('matches the apex written as %s', (name) => {
    const { flipped } = promoteText(before, ZONE, { name });
    expect(flipped.map((f) => f.label)).toEqual(['A @', 'MX @', 'TXT @']);
  });

  it('needs every selector to match', () => {
    const { flipped } = promoteText(before, ZONE, { name: 'www', type: 'CNAME' });
    expect(flipped).toEqual([{ label: 'CNAME www', value: 'example.net' }]);
    expect(promoteText(before, ZONE, { name: 'www', type: 'A' }).flipped).toEqual([]);
  });

  it('never touches a managed record, and leaves text unchanged when nothing matches', () => {
    const result = promoteText(before, ZONE, { name: 'api' });
    expect(result.flipped).toEqual([]);
    expect(result.text).toBe(before);
  });

  it('shows data for a data-typed record', () => {
    const srv = [
      'zone: example.com',
      'credential: default',
      'records:',
      '  - name: _sip._tcp',
      '    type: SRV',
      '    data: { priority: 10, weight: 1, port: 443, target: sip.example.net }',
      '    managed: false',
      '    protected: imported, not yet reviewed',
      '',
    ].join('\n');
    expect(promoteText(srv, ZONE, {}).flipped).toEqual([
      { label: 'SRV _sip._tcp', value: '{"priority":10,"weight":1,"port":443,"target":"sip.example.net"}' },
    ]);
  });
});
