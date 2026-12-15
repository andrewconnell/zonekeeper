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
];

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
  if (name === '_domainconnect') return 'Domain Connect: used by the DNS provider';
  if (txt) {
    if (name.startsWith('_github-challenge-')) return 'GitHub domain verification';
    const known = VERIFICATIONS.find(({ prefix }) => content.startsWith(prefix));
    if (known) return `${known.service} domain verification`;
  }
  return GENERIC_REASON;
}
