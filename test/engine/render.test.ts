import { describe, expect, it } from 'vitest';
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
  it('reports no changes for an empty plan', () => {
    expect(renderMarkdown(emptyPlan)).toMatch(/no changes/i);
  });

  it('lists managed changes but omits noops', () => {
    const output = renderMarkdown(plan);
    expect(output).toContain('CNAME www');
    expect(output).toContain('TXT _atproto');
    expect(output).not.toContain('A @');
  });

  it('separates protected drift under its own heading', () => {
    const output = renderMarkdown(plan);
    expect(output).toMatch(/## Protected/);
    expect(output).toContain('TXT _dmarc');
  });

  it('states plainly that protected and undeclared records are not written', () => {
    const output = renderMarkdown(plan);
    expect(output).toMatch(/not applied|never written|no changes will be made/i);
  });

  it('lists undeclared records under their own heading', () => {
    const output = renderMarkdown(plan);
    expect(output).toMatch(/## Undeclared/);
    expect(output).toContain('TXT mystery');
  });

  it('marks every protected line as not applied', () => {
    const output = renderMarkdown(plan);
    const protectedLine = output.split('\n').find((l) => l.includes('TXT _dmarc'));
    expect(protectedLine).toContain('NOT APPLIED');
  });

  it('marks every undeclared line as not applied', () => {
    const output = renderMarkdown(plan);
    const undeclaredLine = output.split('\n').find((l) => l.includes('TXT mystery'));
    expect(undeclaredLine).toContain('NOT APPLIED');
  });

  it('never marks a managed change as not applied', () => {
    const output = renderMarkdown(plan);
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
    expect(renderMarkdown(protectedOnly)).toMatch(/## Managed: will be applied\n\n_None\._/);
  });

  it('leaves out the undeclared section', () => {
    expect(renderMarkdown(protectedOnly)).not.toMatch(/## Undeclared/);
  });
});

describe('renderJson', () => {
  it('round-trips through JSON.parse', () => {
    expect(JSON.parse(renderJson(plan)).managed).toHaveLength(3);
  });
});
