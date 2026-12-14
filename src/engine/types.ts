/** Record types Zonekeeper knows how to declare and diff. */
export type RecordType =
  | 'A'
  | 'AAAA'
  | 'CNAME'
  | 'MX'
  | 'TXT'
  | 'SRV'
  | 'SVCB'
  | 'HTTPS'
  | 'CAA'
  | 'NS'
  | 'DS';

import type { SvcParams } from './svcb.ts';

/**
 * Structured payload for record types Cloudflare models with `data`.
 * A declared SVCB or HTTPS record carries `params`; the live one carries
 * Cloudflare's `value` string instead.
 */
export type RecordData = Record<string, string | number | SvcParams>;

/** One record as declared in a zone file. */
export interface DeclaredRecord {
  /** '@' for the zone apex, otherwise the label(s) left of the zone name. */
  name: string;
  type: RecordType;
  /** Simple types (A, AAAA, CNAME, TXT, MX target). */
  content?: string;
  /** Structured types (SRV, SVCB, HTTPS, CAA, DS). */
  data?: RecordData;
  /** MX only. Cloudflare keeps MX priority beside content, not inside data. */
  priority?: number;
  /** Valid only on A, AAAA, CNAME. */
  proxied?: boolean;
  /** 1 means "auto". Proxied records are always 1. */
  ttl?: number;
  /** Compared and sent only when declared; '' manages it as empty. */
  comment?: string;
  /** Cloudflare record tags, `name:value`. Compared and sent only when declared. */
  tags?: string[];
  /** true: CI applies changes. false: CI reports differences and never writes. */
  managed: boolean;
  /** Required, non-empty, when managed is false. Explains why. */
  protected?: string;
  /** 'absent' asks apply() to delete a managed record. Defaults to 'present'. */
  state?: 'present' | 'absent';
}

export interface ZoneFile {
  zone: string;
  /** Optional pin; without it the zone is looked up by name. */
  zoneId?: string;
  /** Names the token pair ZONEKEEPER_<NAME>_READ / _EDIT. */
  credential: string;
  checks?: { mail?: 'present' | 'none' };
  records: DeclaredRecord[];
}

/** One record as returned by the Cloudflare DNS API. */
export interface LiveRecord {
  id: string;
  /** Cloudflare returns the fully-qualified name. */
  name: string;
  type: RecordType;
  content: string;
  data?: RecordData;
  priority?: number;
  proxied?: boolean;
  ttl: number;
  comment: string | null;
  tags?: string[];
  /** Cloudflare marks records it owns (Workers custom domains) read-only. */
  locked?: boolean;
  meta?: { read_only?: boolean };
}

export type PlanAction = 'create' | 'update' | 'delete' | 'noop';

export interface PlanItem {
  action: PlanAction;
  managed: boolean;
  /** Stable human-readable identity, e.g. "TXT _dmarc". */
  key: string;
  declared?: DeclaredRecord;
  live?: LiveRecord;
  /** Field names that differ. Populated for 'update'. */
  fields?: string[];
  /** The declared `protected` reason. Populated when managed is false. */
  reason?: string;
}

/**
 * The three buckets are the whole safety model:
 * - managed:    apply() performs these.
 * - protected:  differences on managed:false records. Reported, never written.
 * - undeclared: live records absent from the zone file. Reported, never deleted.
 */
export interface Plan {
  managed: PlanItem[];
  protected: PlanItem[];
  undeclared: PlanItem[];
  /** Live records Cloudflare owns. Listed as information, never drift, never written. */
  cloudflareOwned?: PlanItem[];
  /** Things the reviewer should know that are not changes. */
  warnings?: string[];
  /** The zone's DNSSEC status as Cloudflare reports it, or 'unreadable'. */
  dnssec?: string;
}

/** True when anything anywhere differs from the declaration. */
export function hasDrift(plan: Plan): boolean {
  return [...plan.managed, ...plan.protected, ...plan.undeclared].some(
    (item) => item.action !== 'noop',
  );
}

/**
 * The DNS operations the engine needs. `CloudflareDns` is the only
 * implementation, and the only module that talks to Cloudflare.
 */
export interface DnsApi {
  listRecords(): Promise<LiveRecord[]>;
  createRecord(body: object): Promise<LiveRecord>;
  updateRecord(id: string, body: object): Promise<LiveRecord>;
  deleteRecord(id: string): Promise<void>;
  /** Read-only. Zonekeeper never changes DNSSEC or any other zone setting. */
  dnssecStatus(): Promise<string>;
}
