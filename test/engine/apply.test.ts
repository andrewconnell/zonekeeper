import { describe, expect, it, vi } from 'vitest';
import { applyPlan, toApiBody } from '../../src/engine/apply.ts';
import type { DeclaredRecord, DnsApi, Plan } from '../../src/engine/types.ts';

const ZONE = 'example.com';

function fakeApi() {
  return {
    listRecords: vi.fn(),
    createRecord: vi.fn(async () => ({}) as never),
    updateRecord: vi.fn(async () => ({}) as never),
    deleteRecord: vi.fn(async () => undefined),
  } as unknown as DnsApi & {
    createRecord: ReturnType<typeof vi.fn>;
    updateRecord: ReturnType<typeof vi.fn>;
    deleteRecord: ReturnType<typeof vi.fn>;
  };
}

const declared = (over: Partial<DeclaredRecord> = {}): DeclaredRecord => ({
  name: 'www',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  managed: true,
  ...over,
});

describe('toApiBody', () => {
  it('qualifies the name and carries content, proxied, ttl and comment', () => {
    const body = toApiBody(declared({ comment: 'note', ttl: 1 }), ZONE) as Record<string, unknown>;
    expect(body.name).toBe('www.example.com');
    expect(body.type).toBe('A');
    expect(body.content).toBe('192.0.2.1');
    expect(body.proxied).toBe(true);
    expect(body.ttl).toBe(1);
    expect(body.comment).toBe('note');
  });

  it('carries priority for MX and omits proxied', () => {
    const record = declared({ type: 'MX', content: 'mail.example.com', priority: 0, proxied: undefined });
    const body = toApiBody(record, ZONE) as Record<string, unknown>;
    expect(body.priority).toBe(0);
    expect(body).not.toHaveProperty('proxied');
  });

  it('renders SVCB and HTTPS params into the value Cloudflare holds', () => {
    for (const type of ['SVCB', 'HTTPS'] as const) {
      const record = declared({
        name: '_index._agents',
        type,
        content: undefined,
        proxied: undefined,
        data: { priority: 1, target: 'www.example.com.', params: { alpn: ['h2', 'h3'], port: 443 } },
      });
      const body = toApiBody(record, ZONE) as Record<string, unknown>;
      expect(body.data).toEqual({ priority: 1, target: 'www.example.com.', value: 'alpn="\\"h2,h3\\"" port="443"' });
    }
  });

  it('sends an empty value for an AliasMode record with no params', () => {
    const record = declared({ name: '@', type: 'HTTPS', content: undefined, proxied: undefined, data: { priority: 0, target: 'cdn.example.net.' } });
    expect((toApiBody(record, ZONE) as { data: unknown }).data).toEqual({ priority: 0, target: 'cdn.example.net.', value: '' });
  });

  it('carries data for SRV and omits content', () => {
    const record = declared({
      name: '_sip._tcp',
      type: 'SRV',
      content: undefined,
      proxied: undefined,
      data: { priority: 1, weight: 1, port: 443, target: 'sip.example.net' },
    });
    const body = toApiBody(record, ZONE) as Record<string, unknown>;
    expect(body.data).toEqual({ priority: 1, weight: 1, port: 443, target: 'sip.example.net' });
    expect(body).not.toHaveProperty('content');
  });
});

describe('toApiBody tags', () => {
  it('sends declared tags', () => {
    const body = toApiBody(declared({ tags: ['owner:web'] }), ZONE) as Record<string, unknown>;
    expect(body.tags).toEqual(['owner:web']);
  });

  it('sends no tags key when none are declared', () => {
    expect(toApiBody(declared(), ZONE)).not.toHaveProperty('tags');
  });
});

describe('toApiBody defaults', () => {
  it('sends auto ttl and proxied false when they are omitted, and no comment', () => {
    const body = toApiBody(declared({ proxied: undefined }), ZONE) as Record<string, unknown>;
    expect(body.ttl).toBe(1);
    expect(body.proxied).toBe(false);
    expect(body).not.toHaveProperty('comment');
  });

  it('sends comment: "" so an empty comment is managed', () => {
    expect(toApiBody(declared({ comment: '' }), ZONE)).toHaveProperty('comment', '');
  });

  it('sends priority 0 for an MX that omits it, and empty content when there is none', () => {
    const record = declared({ type: 'MX', content: undefined, proxied: undefined });
    const body = toApiBody(record, ZONE) as Record<string, unknown>;
    expect(body.priority).toBe(0);
    expect(body.content).toBe('');
  });
});

describe('applyPlan', () => {
  it('performs creates, then updates, then deletes', async () => {
    const api = fakeApi();
    const order: string[] = [];
    api.createRecord.mockImplementation(async () => {
      order.push('create');
      return {} as never;
    });
    api.updateRecord.mockImplementation(async () => {
      order.push('update');
      return {} as never;
    });
    api.deleteRecord.mockImplementation(async () => {
      order.push('delete');
    });

    const plan: Plan = {
      managed: [
        { action: 'delete', managed: true, key: 'A old', live: { id: 'r9' } as never },
        { action: 'update', managed: true, key: 'A www', declared: declared(), live: { id: 'r1' } as never },
        { action: 'create', managed: true, key: 'A new', declared: declared({ name: 'new' }) },
      ],
      protected: [],
      undeclared: [],
    };

    const result = await applyPlan(plan, api, ZONE);

    expect(order).toEqual(['create', 'update', 'delete']);
    expect(result).toEqual({ created: 1, updated: 1, deleted: 1 });
  });

  it('never writes protected records', async () => {
    const api = fakeApi();
    const plan: Plan = {
      managed: [],
      protected: [
        {
          action: 'update',
          managed: false,
          key: 'TXT _dmarc',
          declared: declared({ managed: false, protected: 'mail' }),
          live: { id: 'r2' } as never,
        },
      ],
      undeclared: [],
    };

    const result = await applyPlan(plan, api, ZONE);

    expect(api.createRecord).not.toHaveBeenCalled();
    expect(api.updateRecord).not.toHaveBeenCalled();
    expect(api.deleteRecord).not.toHaveBeenCalled();
    expect(result).toEqual({ created: 0, updated: 0, deleted: 0 });
  });

  it('never deletes undeclared records', async () => {
    const api = fakeApi();
    const plan: Plan = {
      managed: [],
      protected: [],
      undeclared: [
        { action: 'delete', managed: false, key: 'TXT mystery', live: { id: 'r3' } as never },
      ],
    };

    await applyPlan(plan, api, ZONE);

    expect(api.deleteRecord).not.toHaveBeenCalled();
  });

  it('skips noop items', async () => {
    const api = fakeApi();
    const plan: Plan = {
      managed: [{ action: 'noop', managed: true, key: 'A www', declared: declared() }],
      protected: [],
      undeclared: [],
    };

    const result = await applyPlan(plan, api, ZONE);

    expect(result).toEqual({ created: 0, updated: 0, deleted: 0 });
    expect(api.updateRecord).not.toHaveBeenCalled();
  });

  it('skips items that lack the record they would act on', async () => {
    const api = fakeApi();
    const plan: Plan = {
      managed: [
        { action: 'create', managed: true, key: 'A a' },
        { action: 'update', managed: true, key: 'A b', declared: declared() },
        { action: 'delete', managed: true, key: 'A c' },
      ],
      protected: [],
      undeclared: [],
    };

    const result = await applyPlan(plan, api, ZONE);

    expect(result).toEqual({ created: 0, updated: 0, deleted: 0 });
    expect(api.createRecord).not.toHaveBeenCalled();
    expect(api.updateRecord).not.toHaveBeenCalled();
    expect(api.deleteRecord).not.toHaveBeenCalled();
  });

  it('updates with only the declared fields, leaving comment and tags alone when undeclared', async () => {
    const api = fakeApi();
    const plan: Plan = {
      managed: [
        {
          action: 'update',
          managed: true,
          key: 'A www',
          declared: declared(),
          live: { id: 'r1', comment: 'set in the dashboard', tags: ['owner:web'] } as never,
        },
      ],
      protected: [],
      undeclared: [],
    };
    await applyPlan(plan, api, ZONE);
    expect(api.updateRecord.mock.calls[0]).toEqual([
      'r1',
      { name: 'www.example.com', type: 'A', ttl: 1, content: '192.0.2.1', proxied: true },
    ]);
  });

  it('sends the declared tags on an update, not the live ones', async () => {
    const api = fakeApi();
    const plan: Plan = {
      managed: [
        { action: 'update', managed: true, key: 'A www', declared: declared({ tags: [] }), live: { id: 'r1', tags: ['owner:web'] } as never },
      ],
      protected: [],
      undeclared: [],
    };
    await applyPlan(plan, api, ZONE);
    expect(api.updateRecord.mock.calls[0]![1]).toMatchObject({ tags: [] });
  });
});
