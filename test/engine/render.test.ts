import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/engine/diff.ts';
import { renderJson, renderMarkdown } from '../../src/engine/render.ts';
import type { Plan } from '../../src/engine/types.ts';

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

  it('marks every undeclared line as not applied', () => {
    const output = renderMarkdown(plan, 'example.com');
    const undeclaredLine = output.split('\n').find((l) => l.includes('TXT mystery'));
    expect(undeclaredLine).toContain('NOT APPLIED');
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
