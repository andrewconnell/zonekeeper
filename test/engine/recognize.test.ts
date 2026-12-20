import { describe, expect, it } from 'vitest';
import { GENERIC_REASON, protectedReason } from '../../src/engine/recognize.ts';
import type { LiveRecord, RecordType } from '../../src/engine/types.ts';

const ZONE = 'example.com';
const record = (type: RecordType, name: string, content: string): LiveRecord => ({
  id: 'r1',
  name: name === '@' ? ZONE : `${name}.${ZONE}`,
  type,
  content,
  ttl: 1,
  comment: null,
});

describe('protectedReason', () => {
  it.each([
    ['MX', '@', 'mail.example.net', 'delivers mail for the domain'],
    ['TXT', '@', '"v=spf1 include:_spf.example.net -all"', 'SPF: authorizes mail senders'],
    ['TXT', '_dmarc', 'v=DMARC1; p=none', 'DMARC: mail authentication policy'],
    ['TXT', 's1._domainkey', 'v=DKIM1; k=rsa; p=abc', 'DKIM key, usually rotated by the mail provider'],
    ['CNAME', 's1._domainkey', 's1.dkim.example.net', 'DKIM key, usually rotated by the mail provider'],
    ['CNAME', '_domainconnect', 'connect.example.net', 'Domain Connect: used by the DNS provider'],
    ['TXT', '_domainconnect', 'anything', 'Domain Connect: used by the DNS provider'],
    ['TXT', '@', 'google-site-verification=abc', 'Google domain verification'],
    ['TXT', '@', 'MS=ms123', 'Microsoft domain verification'],
    ['TXT', '@', 'ms-domain-verification=abc', 'Microsoft domain verification'],
    ['TXT', '@', 'facebook-domain-verification=abc', 'Facebook domain verification'],
    ['TXT', '@', 'apple-domain-verification=abc', 'Apple domain verification'],
    ['TXT', '@', 'atlassian-domain-verification=abc', 'Atlassian domain verification'],
    ['TXT', '@', 'docusign=abc', 'DocuSign domain verification'],
    ['TXT', '@', 'stripe-verification=abc', 'Stripe domain verification'],
    ['TXT', '@', '"zoom-domain-verification=abc"', 'Zoom domain verification'],
    ['TXT', '@', 'ahrefs-site-verification_abc123', 'Ahrefs domain verification'],
    ['TXT', '@', 'openai-domain-verification=dv-abc', 'OpenAI domain verification'],
    ['TXT', '_github-challenge-example-org', 'abc123', 'GitHub domain verification'],
    ['TXT', '_mta-sts', 'v=STSv1; id=20261219', 'MTA-STS: announces the mail TLS policy and its id'],
    ['CNAME', 'mta-sts', 'policy.example.net', 'MTA-STS: serves the mail TLS policy file'],
    ['A', 'mta-sts', '192.0.2.1', 'MTA-STS: serves the mail TLS policy file'],
    ['AAAA', 'mta-sts', '2001:db8::1', 'MTA-STS: serves the mail TLS policy file'],
    ['TXT', '_smtp._tls', 'v=TLSRPTv1; rua=mailto:tls@example.com', 'TLS-RPT: where mail servers send TLS failure reports'],
    ['TXT', 'mta-sts', 'anything', GENERIC_REASON],
    ['CNAME', '_mta-sts', '_mta-sts.provider.example.net', 'MTA-STS: announces the mail TLS policy and its id'],
    ['A', '_mta-sts', '192.0.2.1', GENERIC_REASON],
    ['TXT', '@', 'hello world', GENERIC_REASON],
    ['A', 's1._domainkey', '192.0.2.1', GENERIC_REASON],
    ['TXT', '_dmarc.sub', 'v=DMARC1; p=none', GENERIC_REASON],
    ['CNAME', '@', 'google-site-verification=abc', GENERIC_REASON],
    ['A', '@', '192.0.2.1', GENERIC_REASON],
  ] as const)('%s %s %s -> %s', (type, name, content, reason) => {
    expect(protectedReason(record(type, name, content), ZONE)).toBe(reason);
  });

  it('takes the first match: an SPF record at _dmarc is SPF', () => {
    expect(protectedReason(record('TXT', '_dmarc', 'v=spf1 -all'), ZONE)).toBe(
      'SPF: authorizes mail senders',
    );
  });

  it('exports the generic reason promote looks for', () => {
    expect(GENERIC_REASON).toBe('imported, not yet reviewed');
  });
});
