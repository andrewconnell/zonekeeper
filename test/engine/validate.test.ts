import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../../src/engine/validate.ts';
import type { DeclaredRecord, ZoneFile } from '../../src/engine/types.ts';

const check = (zone: ZoneFile): string[] => checkInvariants(zone).map((problem) => problem.message);

const zoneWith = (records: DeclaredRecord[]): ZoneFile => ({
  zone: 'example.com',
  zoneId: '0123456789abcdef0123456789abcdef',
  credential: 'personal',
  records,
});

const mx = (priority = 0): DeclaredRecord => ({
  name: '@',
  type: 'MX',
  content: 'mail.example.com',
  priority,
  managed: false,
  protected: 'mail',
});

const spf: DeclaredRecord = {
  name: '@',
  type: 'TXT',
  content: 'v=spf1 include:spf.example.net -all',
  managed: false,
  protected: 'mail',
};

const dmarc: DeclaredRecord = {
  name: '_dmarc',
  type: 'TXT',
  content: 'v=DMARC1; p=reject; pct=100',
  managed: false,
  protected: 'mail',
};

describe('checkInvariants', () => {
  it('accepts a well-formed zone', () => {
    expect(check(zoneWith([mx(), spf, dmarc]))).toEqual([]);
  });

  it('allows several MX records', () => {
    const backup: DeclaredRecord = { ...mx(10), content: 'backup.example.com' };
    expect(check({ ...zoneWith([mx(0), backup, spf, dmarc]), checks: { mail: 'present' } })).toEqual([]);
  });

  it('does not check MX at all when checks.mail is omitted', () => {
    expect(check(zoneWith([spf, dmarc]))).toEqual([]);
  });

  it('with checks.mail present, rejects a zone with no MX record', () => {
    const problems = checkInvariants({ ...zoneWith([spf, dmarc]), checks: { mail: 'present' } });
    expect(problems).toEqual([
      { path: ['checks', 'mail'], message: 'checks.mail is present, but the zone declares no MX record' },
    ]);
  });

  it('with checks.mail present, does not count an MX marked absent', () => {
    const retiring: DeclaredRecord = { ...mx(), managed: true, protected: undefined, state: 'absent' };
    expect(check({ ...zoneWith([retiring, spf, dmarc]), checks: { mail: 'present' } })).toEqual([
      'checks.mail is present, but the zone declares no MX record',
    ]);
  });

  it('with checks.mail none, accepts a null MX', () => {
    const nullMx: DeclaredRecord = { name: '@', type: 'MX', content: '.', priority: 0, managed: true };
    expect(check({ ...zoneWith([nullMx, spf, dmarc]), checks: { mail: 'none' } })).toEqual([]);
  });

  it('with checks.mail none, accepts a zone with no MX', () => {
    expect(check({ ...zoneWith([spf, dmarc]), checks: { mail: 'none' } })).toEqual([]);
  });

  it('with checks.mail none, rejects an MX that is not a null MX, at the record', () => {
    const notNull: DeclaredRecord = { name: '@', type: 'MX', content: '.', priority: 10, managed: true };
    const problems = checkInvariants({ ...zoneWith([spf, dmarc, mx(), notNull]), checks: { mail: 'none' } });
    expect(problems).toEqual([
      { path: ['records', 2], message: 'MX @: checks.mail is none, so the only MX allowed is a null MX (priority 0, content ".")' },
      { path: ['records', 3], message: 'MX @: checks.mail is none, so the only MX allowed is a null MX (priority 0, content ".")' },
    ]);
  });

  it('rejects an SPF value that does not start with v=spf1', () => {
    const broken: DeclaredRecord = { ...spf, content: 'v=spf2 include:spf.example.net -all' };
    const errors = check(zoneWith([mx(), broken, dmarc]));
    expect(errors.join('\n')).toMatch(/v=spf1/);
  });

  it('rejects a DMARC value with no p= tag', () => {
    const broken: DeclaredRecord = { ...dmarc, content: 'v=DMARC1; pct=100' };
    const errors = check(zoneWith([mx(), spf, broken]));
    expect(errors.join('\n')).toMatch(/p=/);
  });

  it('rejects two records sharing type, name and content', () => {
    const dup: DeclaredRecord = { name: 'x', type: 'TXT', content: 'same', managed: true };
    const errors = check(zoneWith([mx(), spf, dmarc, dup, { ...dup }]));
    expect(errors.join('\n')).toMatch(/duplicate/i);
  });

  it('allows two TXT records at the same name with different content', () => {
    const a: DeclaredRecord = { name: '@', type: 'TXT', content: 'one', managed: true };
    const b: DeclaredRecord = { name: '@', type: 'TXT', content: 'two', managed: true };
    expect(check(zoneWith([mx(), spf, dmarc, a, b]))).toEqual([]);
  });

  it('validates the SPF record at send, not just the apex', () => {
    const sendSpf: DeclaredRecord = {
      name: 'send',
      type: 'TXT',
      content: 'v=spf2 include:spf.example.net -all',
      managed: false,
      protected: 'mail',
    };
    const errors = check(zoneWith([mx(), spf, dmarc, sendSpf]));
    expect(errors.join('\n')).toMatch(/v=spf1/);
  });

  it('rejects an empty protected reason on an unmanaged record', () => {
    const blank: DeclaredRecord = {
      name: 'x',
      type: 'A',
      content: '192.0.2.9',
      managed: false,
      protected: '   ',
    };
    const errors = check(zoneWith([mx(), spf, dmarc, blank]));
    expect(errors.join('\n')).toMatch(/protected/);
  });

  it('rejects an empty content value', () => {
    const empty: DeclaredRecord = { name: 'x', type: 'A', content: '', managed: true };
    const errors = check(zoneWith([mx(), spf, dmarc, empty]));
    expect(errors.join('\n')).toMatch(/content must not be empty/);
  });

  it('rejects a record that sets both content and data', () => {
    const both: DeclaredRecord = {
      name: 'x',
      type: 'A',
      content: '192.0.2.9',
      data: { target: 'nope' },
      managed: true,
    };
    const errors = check(zoneWith([mx(), spf, dmarc, both]));
    expect(errors.join('\n')).toMatch(/not both/);
  });

  it('rejects two SPF records at the same name', () => {
    const second: DeclaredRecord = { ...spf, content: 'v=spf1 include:other.example -all' };
    const errors = check(zoneWith([mx(), spf, second, dmarc]));
    expect(errors.join('\n')).toMatch(/at most one SPF/);
  });

  it('allows SPF records at different names', () => {
    const sendSpf: DeclaredRecord = {
      name: 'send',
      type: 'TXT',
      content: 'v=spf1 include:spf.example.net -all',
      managed: false,
      protected: 'mail',
    };
    expect(check(zoneWith([mx(), spf, sendSpf, dmarc]))).toEqual([]);
  });

  it('rejects two DMARC records at the same name', () => {
    const second: DeclaredRecord = { ...dmarc, content: 'v=DMARC1; p=none' };
    const errors = check(zoneWith([mx(), spf, dmarc, second]));
    expect(errors.join('\n')).toMatch(/at most one DMARC/);
  });

  it('does not count a state: absent SPF record toward the cap', () => {
    const retiring: DeclaredRecord = { ...spf, content: 'v=spf1 include:old.example -all', state: 'absent' };
    expect(check(zoneWith([mx(), spf, retiring, dmarc]))).toEqual([]);
  });

  it('rejects an uppercase record name, at the name', () => {
    const shouting: DeclaredRecord = { ...dmarc, name: '_DMARC' };
    const problems = checkInvariants(zoneWith([mx(), spf, shouting]));
    const problem = problems.find((p) => /lowercase/.test(p.message));
    expect(problem?.path).toEqual(['records', 2, 'name']);
    expect(problem?.message).toBe(
      'TXT _DMARC: record names must be lowercase; a case variant of a protected name would not be protected',
    );
  });

  it('points each record problem at its record', () => {
    const broken: DeclaredRecord = { ...dmarc, content: 'v=DMARC1; pct=100' };
    const [problem] = checkInvariants(zoneWith([mx(), spf, broken]));
    expect(problem?.path).toEqual(['records', 2]);
  });

  it('points a zone-wide problem at what it is about', () => {
    const [problem] = checkInvariants({ ...zoneWith([spf, dmarc]), checks: { mail: 'present' } });
    expect(problem?.path).toEqual(['checks', 'mail']);
  });

  it('points a repeat at its second occurrence', () => {
    const second: DeclaredRecord = { ...spf, content: 'v=spf1 include:other.example -all' };
    const problems = checkInvariants(zoneWith([mx(), spf, dmarc, second]));
    expect(problems.find((p) => /at most one SPF/.test(p.message))?.path).toEqual(['records', 3]);
  });

  it('rejects a TXT record with neither content nor data', () => {
    const bare: DeclaredRecord = { name: 'x', type: 'TXT', managed: true };
    expect(check(zoneWith([mx(), spf, dmarc, bare]))).toEqual(['TXT x: content must not be empty']);
  });

  it('rejects an unmanaged record that has no protected reason at all', () => {
    const bare: DeclaredRecord = { name: 'x', type: 'A', content: '192.0.2.9', managed: false };
    expect(check(zoneWith([mx(), spf, dmarc, bare]))).toEqual(['A x: protected reason must not be empty']);
  });

  it('rejects a managed alias of a protected record written as the zone name', () => {
    // '@' and 'example.com' are the same record to the diff; declared
    // twice, the managed one would claim and delete the protected one.
    const alias: DeclaredRecord = { name: 'example.com', type: 'TXT', content: spf.content, managed: true, state: 'absent' };
    const problems = checkInvariants(zoneWith([mx(), alias, spf, dmarc]));
    expect(problems.map((p) => p.message)).toContain(
      'duplicate record declared 2 times: TXT @ v=spf1 include:spf.example.net -all',
    );
    expect(problems.find((p) => /duplicate/.test(p.message))?.path).toEqual(['records', 2]);
  });

  it('rejects an alias whose data keys are only reordered', () => {
    const srv = (data: Record<string, number | string>, over: Partial<DeclaredRecord> = {}): DeclaredRecord => ({
      name: '_sip._tcp', type: 'SRV', data, managed: true, ...over,
    });
    const problems = check(zoneWith([
      mx(), spf, dmarc,
      srv({ target: 'sip.example.net', port: 443, weight: 1, priority: 1 }, { ttl: 300 }),
      srv({ priority: 1, weight: 1, port: 443, target: 'sip.example.net' }, { managed: false, protected: 'voice' }),
    ]));
    expect(problems.join('\n')).toMatch(/duplicate record declared 2 times: SRV _sip\._tcp/);
  });

  it('counts SPF records at one name however the name is written', () => {
    const second: DeclaredRecord = { ...spf, name: 'example.com', content: 'v=spf1 include:other.example -all' };
    expect(check(zoneWith([mx(), spf, second, dmarc])).join('\n')).toMatch(/@: expected at most one SPF record, found 2/);
  });

  it('rejects an uppercase zone name', () => {
    const problems = checkInvariants({ ...zoneWith([mx(), spf, dmarc]), zone: 'Example.COM' });
    expect(problems).toEqual([
      { path: ['zone'], message: 'zone Example.COM: the zone name must be lowercase' },
    ]);
  });

  it('rejects params on an AliasMode (priority 0) SVCB or HTTPS record', () => {
    const alias = (type: 'SVCB' | 'HTTPS', params?: object): DeclaredRecord =>
      ({ name: '@', type, data: { priority: 0, target: 'cdn.example.net.', ...(params ? { params } : {}) }, managed: true }) as DeclaredRecord;
    expect(checkInvariants(zoneWith([alias('HTTPS', { alpn: ['h2'] })]))).toEqual([
      {
        path: ['records', 0, 'data', 'params'],
        atKey: true,
        message: 'HTTPS @: priority 0 (AliasMode) takes no params; remove them or use a priority of 1 or more',
      },
    ]);
    expect(check(zoneWith([alias('SVCB')]))).toEqual([]);
  });
});
