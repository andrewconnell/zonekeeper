import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/engine/diff.ts';
import { renderJson, renderMarkdown } from '../../src/engine/render.ts';
import type { DeclaredRecord, LiveRecord, Plan } from '../../src/engine/types.ts';

const emptyPlan: Plan = { managed: [], protected: [], undeclared: [] };

const plan: Plan = {
  managed: [
    { action: 'noop', managed: true, key: 'A @' },
    { action: 'update', managed: true, key: 'CNAME www', fields: ['content'] },
    { action: 'create', managed: true, key: 'TXT _atproto' },
  ],
  protected: [
    { action: 'update', managed: false, key: 'TXT _dmarc', reason: 'mail', fields: ['content'] },
  ],
  undeclared: [
    { action: 'delete', managed: false, key: 'TXT mystery', reason: 'not declared' },
  ],
};

describe('renderMarkdown', () => {
  it('titles the plan with its zone', () => {
    expect(renderMarkdown(emptyPlan, 'example.com')).toMatch(/^# DNS plan: example\.com\n/);
    expect(renderMarkdown(plan, 'example.net')).toMatch(/^# DNS plan: example\.net\n/);
  });

  it('reports no changes for an empty plan', () => {
    expect(renderMarkdown(emptyPlan, 'example.com')).toMatch(/no changes/i);
  });

  it('lists managed changes but omits noops', () => {
    const output = renderMarkdown(plan, 'example.com');
    expect(output).toContain('CNAME www');
    expect(output).toContain('TXT _atproto');
    expect(output).not.toContain('A @');
  });

  it('separates protected drift under its own heading', () => {
    const output = renderMarkdown(plan, 'example.com');
    expect(output).toMatch(/## Protected/);
    expect(output).toContain('TXT _dmarc');
  });

  it('states plainly that protected and undeclared records are not written', () => {
    const output = renderMarkdown(plan, 'example.com');
    expect(output).toMatch(/not applied|never written|no changes will be made/i);
  });

  it('lists undeclared records under their own heading', () => {
    const output = renderMarkdown(plan, 'example.com');
    expect(output).toMatch(/## Undeclared/);
    expect(output).toContain('TXT mystery');
  });

  it('marks every protected line as not applied', () => {
    const output = renderMarkdown(plan, 'example.com');
    const protectedLine = output.split('\n').find((l) => l.includes('TXT _dmarc'));
    expect(protectedLine).toContain('NOT APPLIED');
  });

  it('says an undeclared record is not in the zone file and is never deleted', () => {
    const output = renderMarkdown(plan, 'example.com');
    const undeclaredLine = output.split('\n').find((l) => l.includes('TXT mystery'));
    expect(undeclaredLine).toBe('- 🔒 **TXT mystery** is live but not in the zone file — left as it is, never deleted');
  });

  it('never words an undeclared record as a declaration or a delete', () => {
    const output = renderMarkdown(plan, 'example.com');
    const undeclaredLine = output.split('\n').find((l) => l.includes('TXT mystery'))!;
    expect(undeclaredLine).not.toContain('declaration');
    expect(undeclaredLine).not.toContain('(delete)');
  });

  it('never marks a managed change as not applied', () => {
    const output = renderMarkdown(plan, 'example.com');
    const managedLine = output.split('\n').find((l) => l.includes('CNAME www'));
    expect(managedLine).not.toContain('NOT APPLIED');
    expect(managedLine).toContain('`update`');
  });
});

describe('renderMarkdown with protected drift only', () => {
  const protectedOnly: Plan = {
    managed: [{ action: 'noop', managed: true, key: 'A @' }],
    protected: [
      { action: 'update', managed: false, key: 'TXT _dmarc', reason: 'mail', fields: ['content'] },
    ],
    undeclared: [],
  };

  it('says the managed section has nothing to apply', () => {
    expect(renderMarkdown(protectedOnly, 'example.com')).toMatch(/## Managed: will be applied\n\n_None\._/);
  });

  it('leaves out the undeclared section', () => {
    expect(renderMarkdown(protectedOnly, 'example.com')).not.toMatch(/## Undeclared/);
  });
});

describe('renderJson', () => {
  it('round-trips through JSON.parse', () => {
    expect(JSON.parse(renderJson(plan)).managed).toHaveLength(3);
  });
});

describe('renderMarkdown — DNSSEC, warnings and Cloudflare-owned records', () => {
  const owned: Plan = {
    ...emptyPlan,
    dnssec: 'disabled',
    warnings: ['DNSSEC is disabled, so beware'],
    cloudflareOwned: [{ action: 'noop', managed: false, key: 'A api', reason: 'Cloudflare owns this record (read-only)' }],
  };

  it('shows the DNSSEC status under the title', () => {
    expect(renderMarkdown(owned, 'example.com')).toMatch(/^# DNS plan: example\.com\n\nDNSSEC: disabled\n/);
  });

  it('shows warnings and the Cloudflare-owned list even when nothing changes', () => {
    const output = renderMarkdown(owned, 'example.com');
    expect(output).toMatch(/no changes/i);
    expect(output).toContain('> ⚠️ DNSSEC is disabled, so beware');
    expect(output).toContain('## Cloudflare-owned: information only');
    expect(output).toContain('- ℹ️ **A api** — Cloudflare owns this record (read-only)');
  });

  it('shows the replace warning from a real plan', () => {
    const txt = (content: string) => ({ name: '@', type: 'TXT' as const, content, managed: true });
    const live = (id: string, content: string) => ({
      id, name: 'example.com', type: 'TXT' as const, content, ttl: 1, comment: null,
    });
    const built = buildPlan(
      { zone: 'example.com', credential: 'personal', records: [txt('one'), txt('three')] },
      [live('a', 'one'), live('b', 'two')],
    );
    expect(renderMarkdown(built, 'example.com')).toContain(
      '> ⚠️ TXT @: a new value is created beside undeclared `two`',
    );
  });

  it('shows them beside the changes too', () => {
    const output = renderMarkdown({ ...plan, ...owned, managed: plan.managed }, 'example.com');
    expect(output).toContain('## Managed: will be applied');
    expect(output).toContain('> ⚠️ DNSSEC is disabled, so beware');
    expect(output).toContain('## Cloudflare-owned: information only');
  });

  it('says nothing about DNSSEC when the plan carries no status', () => {
    expect(renderMarkdown(emptyPlan, 'example.com')).not.toContain('DNSSEC');
  });
});

describe('renderMarkdown — the values each change writes', () => {
  const zone = 'example.com';
  const live = (over: Partial<LiveRecord> & Pick<LiveRecord, 'id' | 'name' | 'type' | 'content'>): LiveRecord => ({
    ttl: 1,
    comment: null,
    ...over,
  });
  const build = (records: DeclaredRecord[], liveRecords: LiveRecord[]) =>
    buildPlan({ zone, credential: 'personal', records }, liveRecords);
  const linesAfter = (output: string, key: string) => {
    const all = output.split('\n');
    const start = all.findIndex((l) => l.includes(`**${key}**`));
    const rest = all.slice(start + 1);
    const end = rest.findIndex((l) => !l.startsWith('  - '));
    return rest.slice(0, end === -1 ? rest.length : end);
  };

  it('shows the declared value of a create', () => {
    const plan = build(
      [{ name: 'zk-test', type: 'TXT', content: 'hello', ttl: 300, comment: 'test', tags: ['b:2', 'a:1'], managed: true }],
      [],
    );
    expect(linesAfter(renderMarkdown(plan, zone), 'TXT zk-test')).toEqual([
      '  - content: `hello`',
      '  - ttl: `300`',
      '  - comment: `test`',
      '  - tags: `["a:1","b:2"]`',
    ]);
  });

  it('shows proxied on the types that carry it, and auto for TTL 1', () => {
    const plan = build([{ name: 'www', type: 'CNAME', content: 'example.net', proxied: true, managed: true }], []);
    expect(linesAfter(renderMarkdown(plan, zone), 'CNAME www')).toEqual([
      '  - content: `example.net`',
      '  - ttl: `auto`',
      '  - proxied: `true`',
    ]);
  });

  it('shows MX priority and a data payload as key=value pairs', () => {
    const plan = build(
      [
        { name: '@', type: 'MX', content: 'mx.example.net', priority: 10, managed: true },
        { name: '_sip._tcp', type: 'SRV', data: { weight: 5, priority: 1, port: 5060, target: 'sip.example.net' }, managed: true },
      ],
      [],
    );
    const output = renderMarkdown(plan, zone);
    expect(linesAfter(output, 'MX @')).toEqual(['  - content: `mx.example.net`', '  - ttl: `auto`', '  - priority: `10`']);
    expect(linesAfter(output, 'SRV _sip._tcp')[0]).toBe(
      '  - content: `port=5060 priority=1 target="sip.example.net" weight=5`',
    );
  });

  it('shows each changed field of an update as live → declared', () => {
    const plan = build(
      [{ name: 'www', type: 'CNAME', content: 'new.example.net', ttl: 300, managed: true }],
      [live({ id: 'a', name: 'www.example.com', type: 'CNAME', content: 'old.example.net', ttl: 1 })],
    );
    expect(linesAfter(renderMarkdown(plan, zone), 'CNAME www')).toEqual([
      '  - content: `old.example.net` → `new.example.net`',
      '  - ttl: `auto` → `300`',
    ]);
  });

  it('shows a field one side does not have as none', () => {
    const plan = build(
      [
        { name: '@', type: 'MX', content: 'mx.example.net', priority: 20, managed: true },
        { name: 'www', type: 'A', content: '192.0.2.1', comment: 'web', managed: true },
      ],
      [
        live({ id: 'a', name: 'example.com', type: 'MX', content: 'mx.example.net', priority: 10 }),
        live({ id: 'b', name: 'www.example.com', type: 'A', content: '192.0.2.1', proxied: false }),
      ],
    );
    const output = renderMarkdown(plan, zone);
    expect(linesAfter(output, 'MX @')).toEqual(['  - priority: `10` → `20`']);
    expect(linesAfter(output, 'A www')).toEqual(['  - comment: _none_ → `web`']);
  });

  it('shows SVCB params as JSON inside the data pairs', () => {
    const plan = build(
      [{ name: '_svc', type: 'SVCB', data: { priority: 1, target: '.', params: { alpn: ['h2'] } }, managed: true }],
      [],
    );
    expect(linesAfter(renderMarkdown(plan, zone), 'SVCB _svc')[0]).toBe(
      '  - content: `params={"alpn":["h2"]} priority=1 target="."`',
    );
  });

  it('shows the live value a delete removes', () => {
    const plan = build(
      [{ name: 'old', type: 'A', content: '192.0.2.1', managed: true, state: 'absent' }],
      [live({ id: 'a', name: 'old.example.com', type: 'A', content: '192.0.2.1', ttl: 3600, proxied: false })],
    );
    expect(linesAfter(renderMarkdown(plan, zone), 'A old')).toEqual([
      '  - content: `192.0.2.1`',
      '  - ttl: `3600`',
      '  - proxied: `false`',
    ]);
  });

  it('shows the live value of an undeclared record and the drift of a protected one', () => {
    const plan = build(
      [{ name: '_dmarc', type: 'TXT', content: 'v=DMARC1; p=reject', managed: false, protected: 'mail' }],
      [
        live({ id: 'a', name: '_dmarc.example.com', type: 'TXT', content: 'v=DMARC1; p=none' }),
        live({ id: 'b', name: 'stray.example.com', type: 'TXT', content: 'who?' }),
      ],
    );
    const output = renderMarkdown(plan, zone);
    expect(linesAfter(output, 'TXT _dmarc')).toEqual(['  - content: `v=DMARC1; p=none` → `v=DMARC1; p=reject`']);
    expect(linesAfter(output, 'TXT stray')).toEqual(['  - content: `who?`', '  - ttl: `auto`']);
  });

  it('keeps a value with backticks or line breaks inside its code span', () => {
    const plan = build([{ name: 'odd', type: 'TXT', content: 'a`b\nc', managed: true }], []);
    expect(linesAfter(renderMarkdown(plan, zone), 'TXT odd')[0]).toBe('  - content: ``a`b\\nc``');
  });

  it('shows priority only on MX, the one type apply sends it for', () => {
    const plan = build([{ name: 'www', type: 'A', content: '192.0.2.1', priority: 10, managed: true }], []);
    expect(linesAfter(renderMarkdown(plan, zone), 'A www')).toEqual([
      '  - content: `192.0.2.1`',
      '  - ttl: `auto`',
      '  - proxied: `false`',
    ]);
  });

  it('makes bidi controls and invisible characters visible', () => {
    const plan = build([{ name: 'odd', type: 'TXT', content: 'a\u202Eb\u200Bc\uFEFF', managed: true }], []);
    expect(linesAfter(renderMarkdown(plan, zone), 'TXT odd')[0]).toBe('  - content: `a\\u202Eb\\u200Bc\\uFEFF`');
  });

  it('shortens long values only when asked, keeping the start, the end and the length', () => {
    const key = `v=DKIM1; k=rsa; p=${'A'.repeat(300)}END`;
    const plan = build([{ name: 'sel._domainkey', type: 'TXT', content: key, managed: true }], []);
    expect(linesAfter(renderMarkdown(plan, zone), 'TXT sel._domainkey')[0]).toBe(`  - content: \`${key}\``);
    const short = linesAfter(renderMarkdown(plan, zone, { maxValue: 60 }), 'TXT sel._domainkey')[0]!;
    expect(short).toMatch(/^ {2}- content: `v=DKIM1; k=rsa; p=A+…A+END` \(321 chars\)$/);
    expect(short.length).toBeLessThan(100);
  });
});
