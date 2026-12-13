import { describe, expect, it } from 'vitest';
import { canonicalSvcParams, parseSvcParams, renderSvcParams } from '../../src/engine/svcb.ts';
import { AGENTS_API_VALUE } from '../fixtures/cloudflare/agents-records.ts';

describe('parseSvcParams', () => {
  it("reads Cloudflare's API value for the DNS-AID _agents records", () => {
    expect(parseSvcParams(AGENTS_API_VALUE)).toEqual({ alpn: ['h2', 'h3'], port: 443 });
  });

  it('reads plain RFC 9460 presentation format the same way', () => {
    expect(parseSvcParams('alpn=h2,h3 port=443')).toEqual({ alpn: ['h2', 'h3'], port: 443 });
    expect(parseSvcParams('alpn="h2,h3"  port="443"')).toEqual({ alpn: ['h2', 'h3'], port: 443 });
  });

  it('reads every registered key, a bare no-default-alpn, and unregistered keyNNNNN as raw strings', () => {
    const value =
      'mandatory="alpn,port" alpn="\\"h3\\"" no-default-alpn port="8443" ipv4hint="192.0.2.1,192.0.2.2" ' +
      'ech="AEn+DQBFKwAgACABWIHUGj4u+PIggYXcR5JF0gYk3dCRioBW8uJq9H4mKAAIAAEAAQABAANAEnB1YmxpYy50bHMtZWNoLmRldgAA" ' +
      'ipv6hint="2001:db8::1" key65000="a \\"quoted\\" value"';
    expect(parseSvcParams(value)).toEqual({
      mandatory: ['alpn', 'port'],
      alpn: ['h3'],
      'no-default-alpn': true,
      port: 8443,
      ipv4hint: ['192.0.2.1', '192.0.2.2'],
      ech: 'AEn+DQBFKwAgACABWIHUGj4u+PIggYXcR5JF0gYk3dCRioBW8uJq9H4mKAAIAAEAAQABAANAEnB1YmxpYy50bHMtZWNoLmRldgAA',
      ipv6hint: ['2001:db8::1'],
      key65000: 'a "quoted" value',
    });
  });

  it('reads registered keys written by number under their names', () => {
    expect(parseSvcParams('key1=h2 key3=443')).toEqual({ alpn: ['h2'], port: 443 });
  });

  it('keeps a port that is not a number as written, so it shows as a difference', () => {
    expect(parseSvcParams('port=https')).toEqual({ port: 'https' });
  });

  it('reads an empty value as no params', () => {
    expect(parseSvcParams('')).toEqual({});
    expect(parseSvcParams('   ')).toEqual({});
  });
});

describe('renderSvcParams', () => {
  it("writes the _agents params as the exact value Cloudflare's API holds for them", () => {
    expect(renderSvcParams({ port: 443, alpn: ['h2', 'h3'] })).toBe(AGENTS_API_VALUE);
  });

  it('writes keys in key-number order and round-trips through the parser', () => {
    const params = {
      key65000: 'a "quoted" \\ value',
      ipv6hint: ['2001:db8::1'],
      ech: 'AEn+DQ==',
      ipv4hint: ['192.0.2.1', '192.0.2.2'],
      port: 8443,
      'no-default-alpn': true as const,
      alpn: ['h3'],
      mandatory: ['alpn', 'port'],
    };
    const value = renderSvcParams(params);
    expect(value).toBe(
      'mandatory="alpn,port" alpn="\\"h3\\"" no-default-alpn port="8443" ipv4hint="192.0.2.1,192.0.2.2" ' +
        'ech="AEn+DQ==" ipv6hint="2001:db8::1" key65000="a \\"quoted\\" \\\\ value"',
    );
    expect(parseSvcParams(value)).toEqual(params);
  });

  it('round-trips a raw keyNNNNN string that is itself quoted', () => {
    const params = { key65000: '"kept"' };
    expect(parseSvcParams(renderSvcParams(params))).toEqual(params);
  });

  it('keeps key names it does not know, after the numbered keys, in name order', () => {
    const params = parseSvcParams('zeta="1" dohpath="/q{?dns}" alpn="h2"');
    expect(params).toEqual({ zeta: '1', dohpath: '/q{?dns}', alpn: ['h2'] });
    expect(renderSvcParams(params)).toBe('alpn="\\"h2\\"" dohpath="/q{?dns}" zeta="1"');
  });

  it('writes no params as an empty value', () => {
    expect(renderSvcParams({})).toBe('');
  });
});

describe('canonicalSvcParams', () => {
  it('ignores key order, quoting and list formatting', () => {
    expect(canonicalSvcParams(parseSvcParams('port="443" alpn="h2, h3"'))).toBe(
      canonicalSvcParams({ alpn: ['h2', 'h3'], port: 443 }),
    );
  });

  it('keeps list order, because ALPN order is a preference', () => {
    expect(canonicalSvcParams({ alpn: ['h3', 'h2'] })).not.toBe(canonicalSvcParams({ alpn: ['h2', 'h3'] }));
  });
});
