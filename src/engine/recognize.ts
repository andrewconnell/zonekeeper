import { shortName, unquote } from './normalize.ts';
import type { LiveRecord } from './types.ts';

/** The reason every import gives a record it does not recognize. */
export const GENERIC_REASON = 'imported, not yet reviewed';

/** TXT prefixes services ask for to prove you own the domain. */
const VERIFICATIONS: ReadonlyArray<{ prefix: string; service: string }> = [
  { prefix: 'google-site-verification=', service: 'Google' },
  { prefix: 'MS=', service: 'Microsoft' },
  { prefix: 'ms-domain-verification=', service: 'Microsoft' },
  { prefix: 'facebook-domain-verification=', service: 'Facebook' },
  { prefix: 'apple-domain-verification=', service: 'Apple' },
  { prefix: 'atlassian-domain-verification=', service: 'Atlassian' },
  { prefix: 'docusign=', service: 'DocuSign' },
  { prefix: 'stripe-verification=', service: 'Stripe' },
  { prefix: 'zoom-domain-verification=', service: 'Zoom' },
  { prefix: 'ahrefs-site-verification_', service: 'Ahrefs' },
  { prefix: 'openai-domain-verification=', service: 'OpenAI' },
];

/** `label` itself, or `label` for a subdomain: `_mta-sts` or `_mta-sts.sub`. */
const isUnder = (name: string, label: string) => name === label || name.startsWith(`${label}.`);

/**
 * Why an imported record stays protected until someone reviews it. The
 * first rule that matches wins; anything unrecognized gets
 * GENERIC_REASON, which a plain `promote` hands over.
 */
export function protectedReason(record: LiveRecord, zone: string): string {
  const name = shortName(record.name, zone);
  const content = unquote(record.content);
  const txt = record.type === 'TXT';

  if (record.type === 'MX') return 'delivers mail for the domain';
  if (txt && content.startsWith('v=spf1')) return 'SPF: authorizes mail senders';
  if (txt && name === '_dmarc') return 'DMARC: mail authentication policy';
  if ((txt || record.type === 'CNAME') && name.endsWith('._domainkey')) {
    return 'DKIM key, usually rotated by the mail provider';
  }
  if ((txt || record.type === 'CNAME') && isUnder(name, '_mta-sts')) return 'MTA-STS: announces the mail TLS policy and its id';
  if (['A', 'AAAA', 'CNAME'].includes(record.type) && isUnder(name, 'mta-sts')) {
    return 'MTA-STS: serves the mail TLS policy file';
  }
  if (txt && isUnder(name, '_smtp._tls')) return 'TLS-RPT: where mail servers send TLS failure reports';
  if (name === '_domainconnect') return 'Domain Connect: used by the DNS provider';
  if (txt) {
    if (name.startsWith('_github-challenge-')) return 'GitHub domain verification';
    const known = VERIFICATIONS.find(({ prefix }) => content.startsWith(prefix));
    if (known) return `${known.service} domain verification`;
  }
  return GENERIC_REASON;
}
