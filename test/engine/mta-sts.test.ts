import { describe, expect, it } from 'vitest';
import { mtaStsWarnings } from '../../src/engine/mta-sts.ts';
import type { DeclaredRecord, ZoneFile } from '../../src/engine/types.ts';

const zone = (...records: DeclaredRecord[]): ZoneFile => ({ zone: 'example.com', credential: 'default', records });
const txt = (name: string, content: string, extra: Partial<DeclaredRecord> = {}): DeclaredRecord => ({
  name,
  type: 'TXT',
  content,
  managed: true,
  ...extra,
});
const host: DeclaredRecord = { name: 'mta-sts', type: 'CNAME', content: 'policy.example.net', managed: true };
const POLICY = 'v=STSv1; id=20261219T000000';

describe('mtaStsWarnings', () => {
  it('says nothing about a zone without MTA-STS, or a complete one', () => {
    expect(mtaStsWarnings(zone(txt('@', 'v=spf1 -all')))).toEqual([]);
    expect(mtaStsWarnings(zone(txt('_mta-sts', POLICY), host))).toEqual([]);
    expect(mtaStsWarnings(zone(txt('_mta-sts', `"${POLICY}"`), { ...host, type: 'A', content: '192.0.2.1' }))).toEqual([]);
  });

  it('warns when the policy TXT has no host to serve the policy file', () => {
    expect(mtaStsWarnings(zone(txt('_mta-sts', POLICY)))).toEqual([
      'TXT _mta-sts announces an MTA-STS policy, but no mta-sts host (A, AAAA or CNAME) is declared to serve https://mta-sts.example.com/.well-known/mta-sts.txt',
    ]);
  });

  it('warns when a host has no policy TXT to announce it', () => {
    expect(mtaStsWarnings(zone(host))).toEqual([
      'CNAME mta-sts serves an MTA-STS policy, but no TXT _mta-sts is declared to announce it',
    ]);
  });

  it('pairs a subdomain policy with the subdomain host', () => {
    expect(mtaStsWarnings(zone(txt('_mta-sts.sub', POLICY), { ...host, name: 'mta-sts.sub' }))).toEqual([]);
    expect(mtaStsWarnings(zone(txt('_mta-sts.sub', POLICY), host))).toHaveLength(2);
  });

  it('warns when the policy TXT is not v=STSv1 with an id of 1 to 32 letters or digits', () => {
    for (const bad of ['v=STSv1', 'id=1; v=STSv1', 'v=STSv1; id=', 'v=STSv1; id=2026-12-19', `v=STSv1; id=${'a'.repeat(33)}`]) {
      expect(mtaStsWarnings(zone(txt('_mta-sts', bad), host))).toEqual([
        'TXT _mta-sts: expected "v=STSv1; id=<1 to 32 letters or digits>"; change the id with every policy change',
      ]);
    }
    expect(mtaStsWarnings(zone(txt('_mta-sts', 'v=STSv1;id=abc;'), host))).toEqual([]);
  });

  it('ignores records marked absent, and protected records count like managed ones', () => {
    expect(mtaStsWarnings(zone(txt('_mta-sts', POLICY), { ...host, state: 'absent' }))).toHaveLength(1);
    expect(mtaStsWarnings(zone(txt('_mta-sts', POLICY, { managed: false, protected: 'mail' }), host))).toEqual([]);
  });
});
