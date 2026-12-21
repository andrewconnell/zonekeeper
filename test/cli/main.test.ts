import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli/main.ts';
import { packageVersion } from '../../src/version.ts';
import { renderWorkflow } from '../../src/engine/workflow.ts';
import type { LiveRecord } from '../../src/engine/types.ts';
import { fakeCloudflare, type FakeZone } from '../helpers/fake-cloudflare.ts';

const REPO = 'https://github.com/andrewconnell/zonekeeper';
const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const ID_COM = 'ab'.repeat(16);
const ID_NET = '0123456789abcdef0123456789abcdef';

const TOKENS = {
  ZONEKEEPER_PERSONAL_READ: 'personal-read',
  ZONEKEEPER_PERSONAL_EDIT: 'personal-edit',
  ZONEKEEPER_SIDE_PROJECT_READ: 'side-read',
  ZONEKEEPER_SIDE_PROJECT_EDIT: 'side-edit',
};

const live = (over: Partial<LiveRecord>): LiveRecord => ({
  id: 'r1',
  name: 'www.example.com',
  type: 'A',
  content: '192.0.2.1',
  proxied: true,
  ttl: 1,
  comment: null,
  ...over,
});

/** Live zones that match test/fixtures/zones exactly. */
function inSync(): FakeZone[] {
  return [
    {
      id: ID_COM,
      name: 'example.com',
      records: [
        live({ id: 'mx', name: 'example.com', type: 'MX', content: 'mail.example.net', priority: 0, proxied: undefined }),
        live({ id: 'www' }),
      ],
    },
    {
      id: ID_NET,
      name: 'example.net',
      records: [live({ id: 'cname', name: 'www.example.net', type: 'CNAME', content: 'example.com' })],
    },
  ];
}

async function call(
  argv: string[],
  options: { env?: Record<string, string | undefined>; fetch?: typeof fetch; cwd?: string } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: options.env ?? {},
    fetch: options.fetch ?? (() => Promise.reject(new Error('no network in this test'))),
    cwd: options.cwd ?? FIXTURES,
  });
  return { code, out: out.join(''), err: err.join('') };
}

describe('run', () => {
  it('prints the bare version for --version and -v', async () => {
    for (const flag of ['--version', '-v']) {
      expect(await call([flag])).toEqual({ code: 0, out: `${packageVersion()}\n`, err: '' });
    }
  });

  it('prints usage with no arguments', async () => {
    const { code, out, err } = await call([]);
    expect(code).toBe(0);
    expect(err).toBe('');
    expect(out).toContain(`zonekeeper ${packageVersion()}\n`);
    expect(out).toContain('zonekeeper plan [zone...] [--json] [--exit-code]');
    expect(out).toContain('ZONEKEEPER_<CREDENTIAL>_READ');
    expect(out).toContain('zonekeeper import <zone>');
    expect(out).toContain('zonekeeper promote <zone>');
    expect(out).toContain('zonekeeper init <zone>');
    expect(out).toContain('--from-cf-dns <path>');
    expect(out).toContain(`${REPO}\n`);
  });

  it('rejects an unknown command', async () => {
    expect(await call(['frobnicate'])).toEqual({
      code: 1,
      out: '',
      err: 'zonekeeper: unknown command "frobnicate". Run zonekeeper with no arguments for usage.\n',
    });
  });

  it('rejects an option the command does not take', async () => {
    const { code, err } = await call(['validate', '--json']);
    expect(code).toBe(1);
    expect(err).toMatch(/^zonekeeper validate: Unknown option '--json'/);
  });
});

describe('zonekeeper validate', () => {
  it('validates every zone in the default zones folder', async () => {
    expect(await call(['validate'])).toEqual({
      code: 0,
      out: '✔ zones/example.com.yaml is valid\n✔ zones/example.net.yaml is valid\n',
      err: '',
    });
  });

  it('prints MTA-STS advice as a warning and still passes, annotating in Actions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zonekeeper-'));
    mkdirSync(join(dir, 'zones'));
    writeFileSync(
      join(dir, 'zones', 'example.com.yaml'),
      'zone: example.com\ncredential: personal\nrecords:\n  - name: mta-sts\n    type: CNAME\n    content: policy.example.net\n    managed: true\n',
    );
    const message = 'CNAME mta-sts serves an MTA-STS policy, but no TXT _mta-sts is declared to announce it';
    expect(await call(['validate'], { cwd: dir, env: { GITHUB_ACTIONS: 'true' } })).toEqual({
      code: 0,
      out: `✔ zones/example.com.yaml is valid\n::warning file=zones/example.com.yaml::${message}\n`,
      err: `⚠ zones/example.com.yaml: ${message}\n`,
    });
    expect((await call(['validate'], { cwd: dir, env: { GITHUB_ACTIONS: 'false' } })).out).toBe('✔ zones/example.com.yaml is valid\n');
  });

  it('validates only the named zones in another folder', async () => {
    const { code, out } = await call(['validate', '--zones', 'zones', 'example.net']);
    expect(code).toBe(0);
    expect(out).toBe('✔ zones/example.net.yaml is valid\n');
  });

  it('prints problems as paths relative to the working directory, and annotates in Actions', async () => {
    const { code, out, err } = await call(['validate', '--zones', 'zones-mixed'], { env: { GITHUB_ACTIONS: 'true' } });
    expect(code).toBe(1);
    expect(err).toContain('zones-mixed/example.org.yaml:1:7: zone: example.com does not match the file name; expected example.org\n');
    expect(out).toContain('::error file=zones-mixed/example.org.yaml,line=1,col=7::zone: example.com');
  });

  it('writes no annotations outside Actions', async () => {
    const { out } = await call(['validate', '--zones', 'zones-mixed'], { env: { GITHUB_ACTIONS: 'false' } });
    expect(out).toBe('');
  });

  it('reports a named zone with no file', async () => {
    const { code, err } = await call(['validate', 'example.org']);
    expect(code).toBe(1);
    expect(err).toBe(`zonekeeper: no zone file for example.org: expected ${join(FIXTURES, 'zones', 'example.org.yaml')}\n`);
  });
});

describe('zonekeeper plan', () => {
  it('plans every zone with its read token and reports no changes', async () => {
    const cf = fakeCloudflare(inSync());
    const { code, out, err } = await call(['plan'], { env: TOKENS, fetch: cf.fetch });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('# DNS plan: example.com\n\nDNSSEC: active\n\nNo changes');
    expect(out).toContain('# DNS plan: example.net\n\nDNSSEC: active\n\nNo changes');
    expect(new Set(cf.calls.map((c) => c.token))).toEqual(new Set(['personal-read', 'side-read']));
  });

  it('reads DNSSEC read-only, warns about _agents records without it, and lists Cloudflare-owned records', async () => {
    const zones = inSync();
    zones[0]!.dnssec = 'disabled';
    zones[0]!.records.push(
      live({ id: 'agents', name: '_index._agents.example.com', type: 'SVCB', data: { priority: 1, target: 'www.example.com.', value: 'port="443"' } }),
      live({ id: 'worker', name: 'api.example.com', type: 'AAAA', content: '100::', meta: { read_only: true } }),
    );
    const cf = fakeCloudflare(zones);
    const { code, out } = await call(['plan', 'example.com', '--exit-code'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(2);
    expect(out).toContain('DNSSEC: disabled\n\n> ⚠️ DNSSEC is disabled, so DNS-AID scanners treat the _agents SVCB records as unvalidated');
    expect(out).toContain('- ℹ️ **AAAA api** — Cloudflare owns this record (read-only)');
    expect(out).toContain('**SVCB _index._agents** is live but not in the zone file');
    expect(out).not.toContain('**AAAA api** differs');
    expect(cf.calls.filter((c) => c.path.endsWith('/dnssec')).map((c) => c.method)).toEqual(['GET']);
  });

  it('looks up an unpinned zone by name and reads a pinned one by id', async () => {
    const cf = fakeCloudflare(inSync());
    await call(['plan'], { env: TOKENS, fetch: cf.fetch });
    const paths = cf.calls.map((c) => c.path);
    expect(paths).toContain('/zones?name=example.com');
    expect(paths).toContain(`/zones/${ID_NET}`);
  });

  it('exits 2 with --exit-code when anything drifts, and prints JSON keyed by zone', async () => {
    const zones = inSync();
    zones[0]!.records[1]!.content = '192.0.2.9';
    const cf = fakeCloudflare(zones);
    const { code, out } = await call(['plan', '--json', '--exit-code'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(2);
    const plans = JSON.parse(out) as Record<string, { managed: { action: string }[] }>;
    expect(Object.keys(plans)).toEqual(['example.com', 'example.net']);
    expect(plans['example.com']!.managed.map((m) => m.action)).toContain('update');
  });

  it('exits 0 with --exit-code when nothing drifts', async () => {
    const cf = fakeCloudflare(inSync());
    expect((await call(['plan', '--exit-code'], { env: TOKENS, fetch: cf.fetch })).code).toBe(0);
  });

  it('shows each managed change as live → declared, in full', async () => {
    const zones = inSync();
    zones[0]!.records[1]!.content = '192.0.2.9';
    const { out } = await call(['plan', 'example.com'], { env: TOKENS, fetch: fakeCloudflare(zones).fetch });
    expect(out).toMatch(/\n {2}- content: `192\.0\.2\.9` → `[^`]+`\n/);
  });

  it('exits 0 on drift without --exit-code', async () => {
    const zones = inSync();
    zones[0]!.records[1]!.content = '192.0.2.9';
    expect((await call(['plan'], { env: TOKENS, fetch: fakeCloudflare(zones).fetch })).code).toBe(0);
  });

  it('exits 1 with --expect-no-changes and names the zones with managed changes', async () => {
    const zones = inSync();
    zones[0]!.records[1]!.content = '192.0.2.9';
    const { code, err } = await call(['plan', '--expect-no-changes'], { env: TOKENS, fetch: fakeCloudflare(zones).fetch });
    expect(code).toBe(1);
    expect(err).toBe('zonekeeper: expected no managed changes, but example.com has 1\n');
  });

  it('exits 0 with --expect-no-changes when only protected or undeclared records differ', async () => {
    const zones = inSync();
    zones[0]!.records[0]!.content = 'mail.example.org';
    zones[1]!.records.push(live({ id: 'extra', name: 'extra.example.net' }));
    const { code, err } = await call(['plan', '--expect-no-changes'], { env: TOKENS, fetch: fakeCloudflare(zones).fetch });
    expect(err).toBe('');
    expect(code).toBe(0);
  });

  it('names every missing token before touching the network', async () => {
    const cf = fakeCloudflare(inSync());
    const { code, err } = await call(['plan'], { env: {}, fetch: cf.fetch });
    expect(code).toBe(1);
    expect(err).toBe(
      'zonekeeper: example.com: ZONEKEEPER_PERSONAL_READ is not set: it holds the read token for credential "personal"\n' +
        'zonekeeper: example.net: ZONEKEEPER_SIDE_PROJECT_READ is not set: it holds the read token for credential "side-project"\n',
    );
    expect(cf.calls).toEqual([]);
  });

  it('does nothing on the network when any zone file is invalid', async () => {
    const cf = fakeCloudflare(inSync());
    const { code } = await call(['plan', '--zones', 'zones-mixed'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(1);
    expect(cf.calls).toEqual([]);
  });

  it('fails when a pinned zoneId is another zone', async () => {
    const zones = inSync();
    zones[1]!.name = 'example.org';
    const { code, err } = await call(['plan', 'example.net'], { env: TOKENS, fetch: fakeCloudflare(zones).fetch });
    expect(code).toBe(1);
    expect(err).toBe(
      `zonekeeper: example.net: zoneId ${ID_NET} is example.org in Cloudflare, not example.net: check the pin, and that the token reaches the right account\n`,
    );
  });
});

describe('zonekeeper apply', () => {
  it('applies managed changes with the edit token only, then verifies', async () => {
    const zones = inSync();
    zones[0]!.records = zones[0]!.records.filter((r) => r.id !== 'www');
    const cf = fakeCloudflare(zones);
    const { code, out, err } = await call(['apply', 'example.com'], { env: TOKENS, fetch: cf.fetch });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('# DNS plan: example.com');
    expect(out).toContain('✔ example.com: created 1, updated 0, deleted 0; post-apply verification clean\n');
    expect(new Set(cf.calls.map((c) => c.token))).toEqual(new Set(['personal-edit']));
    expect(zones[0]!.records.map((r) => r.name)).toContain('www.example.com');
  });

  it('keeps a dashboard comment and tags the zone file does not declare', async () => {
    const zones = inSync();
    zones[0]!.records = zones[0]!.records.map((r) =>
      r.id === 'www' ? { ...r, content: '192.0.2.99', comment: 'set in the dashboard', tags: ['owner:web'] } : r,
    );
    const cf = fakeCloudflare(zones);
    const { code, out, err } = await call(['apply', 'example.com'], { env: TOKENS, fetch: cf.fetch });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('✔ example.com: created 0, updated 1, deleted 0; post-apply verification clean\n');
    const www = zones[0]!.records.find((r) => r.id === 'www')!;
    expect(www.content).toBe('192.0.2.1');
    expect(www.comment).toBe('set in the dashboard');
    expect(www.tags).toEqual(['owner:web']);
    expect(cf.calls.filter((c) => c.method === 'PATCH').map((c) => c.path)).toEqual([
      `/zones/${ID_COM}/dns_records/www`,
    ]);
  });

  it('stops at the first zone that fails and leaves the rest alone', async () => {
    const zones = inSync();
    zones[0]!.records = zones[0]!.records.filter((r) => r.id !== 'www');
    zones[1]!.records = [];
    const cf = fakeCloudflare(zones, { failWrites: true });
    const { code, err } = await call(['apply'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(1);
    expect(err).toBe('zonekeeper: example.com: Cloudflare API 500: 500: write refused\n');
    // every zone is planned before any write, but nothing is written to the next one
    expect(cf.calls.some((c) => c.token === 'side-edit' && c.method !== 'GET')).toBe(false);
  });

  it('plans every zone before writing any', async () => {
    const zones = inSync();
    zones[0]!.records = zones[0]!.records.filter((r) => r.id !== 'www');
    zones[1]!.name = 'example.org';
    const cf = fakeCloudflare(zones);
    const { code } = await call(['apply'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(1);
    expect(cf.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('fails before any write when --expected-fingerprint does not match', async () => {
    const zones = inSync();
    zones[0]!.records = zones[0]!.records.filter((r) => r.id !== 'www');
    const cf = fakeCloudflare(zones);
    const wrong = `zk1:${'0'.repeat(64)}`;
    const { code, err } = await call(['apply', '--expected-fingerprint', wrong], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(1);
    expect(err).toMatch(new RegExp(`the plan's fingerprint is zk1:[0-9a-f]{64}, expected ${wrong}; nothing was written`));
    expect(cf.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('applies when --expected-fingerprint matches the plan', async () => {
    const zones = inSync();
    zones[0]!.records = zones[0]!.records.filter((r) => r.id !== 'www');
    const planned = await call(['apply', '--expected-fingerprint', 'zk1:x'], { env: TOKENS, fetch: fakeCloudflare(structuredClone(zones)).fetch });
    const expected = /fingerprint is (zk1:[0-9a-f]{64})/.exec(planned.err)![1]!;
    const cf = fakeCloudflare(zones);
    const { code, out } = await call(['apply', '--expected-fingerprint', expected], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(0);
    expect(out).toContain('✔ example.com: created 1, updated 0, deleted 0; post-apply verification clean\n');
  });

  it('needs the edit tokens, not the read ones', async () => {
    const { code, err } = await call(['apply', 'example.com'], {
      env: { ZONEKEEPER_PERSONAL_READ: 'r' },
      fetch: fakeCloudflare(inSync()).fetch,
    });
    expect(code).toBe(1);
    expect(err).toMatch(/ZONEKEEPER_PERSONAL_EDIT is not set/);
  });
});

describe('zonekeeper snapshot', () => {
  it('prints the live records of one zone as JSON', async () => {
    const cf = fakeCloudflare(inSync());
    const { code, out } = await call(['snapshot', 'example.net'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(0);
    expect((JSON.parse(out) as LiveRecord[]).map((r) => r.id)).toEqual(['cname']);
    expect(new Set(cf.calls.map((c) => c.token))).toEqual(new Set(['side-read']));
  });

  it('writes to --out, relative to the working directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zonekeeper-'));
    const cf = fakeCloudflare(inSync());
    const { code, out } = await call(
      ['snapshot', 'example.com', '--zones', join(FIXTURES, 'zones'), '--out', 'live.json'],
      { env: TOKENS, fetch: cf.fetch, cwd: dir },
    );
    expect(code).toBe(0);
    expect(out).toBe('✔ wrote 2 records to live.json\n');
    expect(JSON.parse(readFileSync(join(dir, 'live.json'), 'utf8'))).toHaveLength(2);
  });

  it('takes exactly one zone', async () => {
    for (const args of [['snapshot'], ['snapshot', 'example.com', 'example.net']]) {
      expect(await call(args)).toEqual({ code: 1, out: '', err: 'zonekeeper snapshot: name exactly one zone\n' });
    }
  });

  it('validates the zone file before it reads anything', async () => {
    const cf = fakeCloudflare(inSync());
    const { code } = await call(['snapshot', 'example.org', '--zones', 'zones-mixed'], { env: TOKENS, fetch: cf.fetch });
    expect(code).toBe(1);
    expect(cf.calls).toEqual([]);
  });

});

describe('paths outside the working directory', () => {
  it('prints absolute paths rather than a chain of ../', async () => {
    const { err } = await call(['validate', '--zones', join(FIXTURES, 'zones-mixed')], { cwd: '/' + 'tmp' });
    expect(err).toContain(`${join(FIXTURES, 'zones-mixed', 'example.org.yaml')}:1:7:`);
    expect(err).not.toContain('../');
  });
});

const tmp = () => mkdtempSync(join(tmpdir(), 'zonekeeper-'));
const mkdirp = (base: string, path: string) => {
  const dir = join(base, path);
  mkdirSync(dir, { recursive: true });
  return dir;
};
const REF = 'abcdef0123456789abcdef0123456789abcdef01';
const CF_DNS = join(FIXTURES, 'cf-dns');

/** example.net as the API returns it, with a PTR the zone file cannot describe. */
function importable(extra: LiveRecord[] = []): FakeZone[] {
  return [
    {
      id: ID_NET,
      name: 'example.net',
      records: [
        live({ id: 'a', name: 'example.net', content: '192.0.2.1' }),
        live({ id: 'mx', name: 'example.net', type: 'MX', content: 'mail.example.com', priority: 10, proxied: undefined }),
        live({ id: 'txt', name: 'example.net', type: 'TXT', content: '"v=spf1 -all"', proxied: undefined }),
        ...extra,
      ],
    },
  ];
}

describe('zonekeeper import', () => {
  const READ = { ZONEKEEPER_DEFAULT_READ: 'default-read' };

  it('writes a protected zone file whose first plan is clean, reading only', async () => {
    const cwd = tmp();
    const cf = fakeCloudflare(importable());
    const { code, out, err } = await call(['import', 'example.net'], { env: READ, fetch: cf.fetch, cwd });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('✔ wrote 3 records to zones/example.net.yaml');
    expect(out).toContain('zonekeeper promote example.net');
    const text = readFileSync(join(cwd, 'zones', 'example.net.yaml'), 'utf8');
    expect(text).toContain('credential: default');
    expect(text).toContain(`zoneId: ${ID_NET}`);
    // the schema link follows the release line that wrote the file
    expect(text.split('\n')[0]).toBe(`# yaml-language-server: $schema=https://raw.githubusercontent.com/andrewconnell/zonekeeper/v${packageVersion().split('.')[0]}/schema/zone.schema.json`);
    expect(cf.calls.every((c) => c.method === 'GET' && c.token === 'default-read')).toBe(true);

    const plan = await call(['plan', 'example.net', '--exit-code'], { env: READ, fetch: cf.fetch, cwd });
    expect(plan.code).toBe(0);
  });

  it('uses the named credential and the named zones folder', async () => {
    const cwd = tmp();
    const cf = fakeCloudflare(importable());
    const { code } = await call(['import', 'example.net', '--credential', 'personal', '--zones', 'dns'], {
      env: TOKENS,
      fetch: cf.fetch,
      cwd,
    });
    expect(code).toBe(0);
    expect(readFileSync(join(cwd, 'dns', 'example.net.yaml'), 'utf8')).toContain('credential: personal');
    expect(cf.calls[0]!.token).toBe('personal-read');
  });

  it('refuses a credential name the schema would reject, before any network call', async () => {
    const cwd = tmp();
    const { code, err } = await call(['import', 'example.net', '--credential', 'Bad_Name'], { env: READ, cwd });
    expect(code).toBe(1);
    expect(err).toMatch(/credential "Bad_Name"/);
    expect(existsSync(join(cwd, 'zones'))).toBe(false);
  });

  it('stops before any network call when the read token is missing', async () => {
    const cwd = tmp();
    const { code, err } = await call(['import', 'example.net'], { cwd });
    expect(code).toBe(1);
    expect(err).toContain('ZONEKEEPER_DEFAULT_READ is not set');
    expect(existsSync(join(cwd, 'zones', 'example.net.yaml'))).toBe(false);
  });

  it('never overwrites a zone file', async () => {
    const cwd = tmp();
    mkdirSync(join(cwd, 'zones'));
    writeFileSync(join(cwd, 'zones', 'example.net.yaml'), 'mine\n');
    const { code, err } = await call(['import', 'example.net'], { env: READ, cwd });
    expect(code).toBe(1);
    expect(err).toContain('zones/example.net.yaml already exists');
    expect(readFileSync(join(cwd, 'zones', 'example.net.yaml'), 'utf8')).toBe('mine\n');
  });

  it.each([[[]], [['example.net', 'example.com']]])('needs exactly one zone (%j)', async (names) => {
    const { code, err } = await call(['import', ...names], { env: READ, cwd: tmp() });
    expect(code).toBe(1);
    expect(err).toBe('zonekeeper import: name exactly one zone\n');
  });

  it('lists records it cannot describe', async () => {
    const cwd = tmp();
    const ptr = live({ id: 'ptr', name: '1.2.example.net', type: 'PTR' as LiveRecord['type'], content: 'host.example.net', proxied: undefined });
    const cf = fakeCloudflare(importable([ptr]));
    const { code, out } = await call(['import', 'example.net'], { env: READ, fetch: cf.fetch, cwd });
    expect(code).toBe(0);
    expect(out).toContain("skipped 1 record Zonekeeper can't describe yet: PTR 1.2");
    expect(out).toContain('untouched in Cloudflare');
  });

  it('counts one record and several skipped ones', async () => {
    const cwd = tmp();
    const odd = (id: string, name: string) =>
      live({ id, name, type: 'PTR' as LiveRecord['type'], content: 'host.example.net', proxied: undefined });
    const cf = fakeCloudflare([
      { id: ID_NET, name: 'example.net', records: [live({ id: 'a', name: 'example.net' }), odd('p1', '1.example.net'), odd('p2', '2.example.net')] },
    ]);
    const { out } = await call(['import', 'example.net'], { env: READ, fetch: cf.fetch, cwd });
    expect(out).toContain('✔ wrote 1 record to');
    expect(out).toContain("skipped 2 records Zonekeeper can't describe yet: PTR 1, PTR 2");
  });

  it('writes a zone that breaks the rules, reports it, and exits 1', async () => {
    const cwd = tmp();
    const spf = live({ id: 'spf2', name: 'example.net', type: 'TXT', content: '"v=spf1 include:example.com -all"', proxied: undefined });
    const cf = fakeCloudflare(importable([spf]));
    const { code, err } = await call(['import', 'example.net'], { env: READ, fetch: cf.fetch, cwd });
    expect(code).toBe(1);
    expect(err).toMatch(/zones\/example\.net\.yaml:\d+:\d+: .*SPF/);
    expect(existsSync(join(cwd, 'zones', 'example.net.yaml'))).toBe(true);
  });

  it('writes a zone with nothing it can describe, and exits 1', async () => {
    const cwd = tmp();
    const ptr = live({ id: 'ptr', name: '1.2.example.net', type: 'PTR' as LiveRecord['type'], content: 'host.example.net' });
    const cf = fakeCloudflare([{ id: ID_NET, name: 'example.net', records: [ptr] }]);
    const { code, err } = await call(['import', 'example.net'], { env: READ, fetch: cf.fetch, cwd });
    expect(code).toBe(1);
    expect(err).toContain('records');
    expect(existsSync(join(cwd, 'zones', 'example.net.yaml'))).toBe(true);
  });

  it('reports an API failure and writes nothing', async () => {
    const cwd = tmp();
    const cf = fakeCloudflare([]);
    const { code, err } = await call(['import', 'example.net'], { env: READ, fetch: cf.fetch, cwd });
    expect(code).toBe(1);
    expect(err).toMatch(/^zonekeeper: example\.net: Cloudflare has no zone example\.net/);
    expect(existsSync(join(cwd, 'zones', 'example.net.yaml'))).toBe(false);
  });

  describe('--from-cf-dns', () => {
    it('converts offline, with no token', async () => {
      const cwd = tmp();
      const { code, out, err } = await call(['import', 'example.com', '--from-cf-dns', join(CF_DNS, 'example.com.yaml')], { cwd });
      expect(err).toBe('');
      expect(code).toBe(0);
      expect(out).toContain('✔ wrote 6 records to zones/example.com.yaml');
      expect(readFileSync(join(cwd, 'zones', 'example.com.yaml'), 'utf8')).toContain('state: absent');
    });

    it('points at plan, not promote, because the cf-dns choices are kept', async () => {
      const { out } = await call(['import', 'example.com', '--from-cf-dns', join(CF_DNS, 'example.com.yaml')], { cwd: tmp() });
      expect(out).toContain('kept every cf-dns choice: 4 managed, 2 protected\n');
      expect(out).toContain('Next: run zonekeeper plan example.com; it should show no managed changes\n');
      expect(out).not.toContain('promote');
    });

    it('refuses a file for another zone', async () => {
      const cwd = tmp();
      const { code, err } = await call(['import', 'example.org', '--from-cf-dns', join(CF_DNS, 'example.com.yaml')], { cwd });
      expect(code).toBe(1);
      expect(err).toBe('zonekeeper: example.org: the cf-dns file is for zone example.com, not example.org\n');
      expect(existsSync(join(cwd, 'zones', 'example.org.yaml'))).toBe(false);
    });

    it('refuses a file that is not a cf-dns zone file', async () => {
      const { code, err } = await call(['import', 'example.com', '--from-cf-dns', join(CF_DNS, 'not-cf-dns.yaml')], { cwd: tmp() });
      expect(code).toBe(1);
      expect(err).toContain('not a cf-dns zone file');
    });

    it('reports a source it cannot read', async () => {
      const { code, err } = await call(['import', 'example.com', '--from-cf-dns', 'nope.yaml'], { cwd: tmp() });
      expect(code).toBe(1);
      expect(err).toContain('cannot read nope.yaml');
    });
  });
});

describe('zonekeeper promote', () => {
  const PROMOTE = join(FIXTURES, 'promote');
  function zonesWith(text: string): string {
    const cwd = tmp();
    mkdirSync(join(cwd, 'zones'));
    writeFileSync(join(cwd, 'zones', 'example.com.yaml'), text);
    return cwd;
  }
  const zoneText = (cwd: string) => readFileSync(join(cwd, 'zones', 'example.com.yaml'), 'utf8');
  const before = readFileSync(join(PROMOTE, 'before.yaml'), 'utf8');

  it('hands over the generic records, offline, and says what it did', async () => {
    const cwd = zonesWith(before);
    const { code, out, err } = await call(['promote', 'example.com'], { cwd });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(zoneText(cwd)).toBe(readFileSync(join(PROMOTE, 'after.yaml'), 'utf8'));
    expect(out).toContain('  A @ 192.0.2.1\n');
    expect(out).toContain('  TXT @ hello world\n');
    expect(out).toContain('✔ promoted 3 records in zones/example.com.yaml');

    const again = await call(['promote', 'example.com'], { cwd });
    expect(again.code).toBe(0);
    expect(again.out).toContain('nothing to promote');
    expect(zoneText(cwd)).toBe(readFileSync(join(PROMOTE, 'after.yaml'), 'utf8'));
  });

  it('hands over what the selectors name, whatever the reason', async () => {
    const cwd = zonesWith(before);
    const { code, out } = await call(['promote', 'example.com', '--type', 'TXT', '--name', '_dmarc'], { cwd });
    expect(code).toBe(0);
    expect(out).toContain('✔ promoted 1 record in');
    expect(zoneText(cwd)).not.toContain('DMARC: mail authentication policy');
  });

  it('fails when a selector matches no protected record', async () => {
    const cwd = zonesWith(before);
    const { code, err } = await call(['promote', 'example.com', '--name', 'nope'], { cwd });
    expect(code).toBe(1);
    expect(err).toContain('no protected record matches');
    expect(zoneText(cwd)).toBe(before);
  });

  it('changes nothing in an invalid zone file', async () => {
    const broken = before.replace('protected: "DMARC: mail authentication policy"', 'protected: ""');
    const cwd = zonesWith(broken);
    const { code, err } = await call(['promote', 'example.com'], { cwd });
    expect(code).toBe(1);
    expect(err).toContain('protected');
    expect(zoneText(cwd)).toBe(broken);
  });

  it.each([[[]], [['example.com', 'example.net']]])('needs exactly one zone (%j)', async (names) => {
    const { code, err } = await call(['promote', ...names], { cwd: tmp() });
    expect(code).toBe(1);
    expect(err).toBe('zonekeeper promote: name exactly one zone\n');
  });
});

describe('zonekeeper init', () => {
  it('imports, then prints the token and secret setup', async () => {
    const cwd = tmp();
    const cf = fakeCloudflare(importable());
    const { code, out, err } = await call(['init', 'example.net', '--credential', 'personal', '--action-ref', REF], { env: TOKENS, fetch: cf.fetch, cwd });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(existsSync(join(cwd, 'zones', 'example.net.yaml'))).toBe(true);
    expect(out.indexOf('✔ wrote')).toBeLessThan(out.indexOf('ZONEKEEPER_PERSONAL_READ'));
    expect(out).toContain('ZONEKEEPER_PERSONAL_READ: Zone → DNS → Read');
    expect(out).toContain('ZONEKEEPER_PERSONAL_EDIT: Zone → DNS → Edit');
    // the environment first, then the read token, then the fallback
    const env = out.indexOf('gh secret set ZONEKEEPER_PERSONAL_EDIT --env zonekeeper-apply\n');
    const read = out.indexOf('gh secret set ZONEKEEPER_PERSONAL_READ\n');
    expect(out.indexOf('repos/{owner}/{repo}/environments/zonekeeper-apply')).toBeGreaterThan(0);
    expect(env).toBeGreaterThan(out.indexOf('repos/{owner}/{repo}/environments/zonekeeper-apply'));
    expect(read).toBeGreaterThan(env);
    expect(out.indexOf('repository secret instead')).toBeGreaterThan(read);
  });

  it('writes the workflow, pinned to the given commit, for every credential in the folder', async () => {
    const cwd = tmp();
    cpSync(join(FIXTURES, 'zones', 'example.com.yaml'), join(mkdirp(cwd, 'zones'), 'example.com.yaml'));
    const cf = fakeCloudflare(importable());
    const { code, out } = await call(['init', 'example.net', '--action-ref', REF], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: cf.fetch, cwd });
    expect(code).toBe(0);
    const workflow = readFileSync(join(cwd, '.github', 'workflows', 'zonekeeper.yml'), 'utf8');
    expect(workflow).toContain(`uses: andrewconnell/zonekeeper@${REF} # v${packageVersion()}`);
    expect(workflow).toContain('ZONEKEEPER_DEFAULT_EDIT: ${{ secrets.ZONEKEEPER_DEFAULT_EDIT }}');
    expect(workflow).toContain('ZONEKEEPER_PERSONAL_EDIT: ${{ secrets.ZONEKEEPER_PERSONAL_EDIT }}');
    expect(workflow).toContain("      - 'zones/**'");
    expect(out).toContain(`✔ wrote .github/workflows/zonekeeper.yml (zonekeeper v${packageVersion()}, ${REF.slice(0, 7)})\n`);
  });

  it('points the workflow at a --zones folder', async () => {
    const cwd = tmp();
    const cf = fakeCloudflare(importable());
    const { code } = await call(['init', 'example.net', '--zones', 'infra/dns', '--action-ref', REF], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: cf.fetch, cwd });
    expect(code).toBe(0);
    expect(existsSync(join(cwd, 'infra', 'dns', 'example.net.yaml'))).toBe(true);
    const workflow = readFileSync(join(cwd, '.github', 'workflows', 'zonekeeper.yml'), 'utf8');
    expect(workflow).toContain("      - 'infra/dns/**'");
    expect(workflow).toContain('          zones: infra/dns\n');
  });

  it('pins the commit of its own release tag when no --action-ref is given', async () => {
    const cwd = tmp();
    const cf = fakeCloudflare(importable());
    const asked: string[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      if (String(input).startsWith('https://api.github.com/')) {
        asked.push(String(input));
        return new Response(JSON.stringify({ sha: REF }));
      }
      return cf.fetch(input, init);
    }) as typeof fetch;
    const { code } = await call(['init', 'example.net'], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: fetchImpl, cwd });
    expect(code).toBe(0);
    expect(asked).toEqual([`https://api.github.com/repos/andrewconnell/zonekeeper/commits/v${packageVersion()}`]);
    expect(readFileSync(join(cwd, '.github', 'workflows', 'zonekeeper.yml'), 'utf8')).toContain(`@${REF} #`);
  });

  it('keeps the zone file and skips the workflow when its release cannot be found', async () => {
    // not found, an answer that is no SHA, and offline
    const answers = [
      () => new Response('{}', { status: 404 }),
      () => new Response(JSON.stringify({ sha: 'nope' })),
      () => {
        throw new TypeError('fetch failed');
      },
    ];
    for (const answer of answers) {
      const cwd = tmp();
      const cf = fakeCloudflare(importable());
      const fetchImpl = (async (input: string, init?: RequestInit) =>
        String(input).startsWith('https://api.github.com/') ? answer() : cf.fetch(input, init)) as typeof fetch;
      const { code, err } = await call(['init', 'example.net'], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: fetchImpl, cwd });
      expect(code).toBe(1);
      expect(existsSync(join(cwd, 'zones', 'example.net.yaml'))).toBe(true);
      expect(existsSync(join(cwd, '.github', 'workflows', 'zonekeeper.yml'))).toBe(false);
      expect(err).toBe(`zonekeeper: could not find the commit for zonekeeper v${packageVersion()}; re-run with --workflow --action-ref <sha>\n`);
    }
  });

  it('leaves an existing workflow alone, adding only a new credential', async () => {
    const cwd = tmp();
    const file = join(mkdirp(cwd, '.github/workflows'), 'zonekeeper.yml');
    writeFileSync(file, '# mine\njobs:\n  plan:\n    env:\n      ZONEKEEPER_DEFAULT_READ: x\n  apply:\n    env: {}\n  preview:\n    env: {}\n');
    const cf = fakeCloudflare(importable());
    const { code, out } = await call(['init', 'example.net', '--credential', 'personal'], { env: TOKENS, fetch: cf.fetch, cwd });
    expect(code).toBe(0);
    const text = readFileSync(file, 'utf8');
    expect(text.startsWith('# mine\n')).toBe(true);
    expect(text).toContain('ZONEKEEPER_PERSONAL_EDIT');
    expect(out).toContain('✔ added to .github/workflows/zonekeeper.yml: jobs.plan.env.ZONEKEEPER_PERSONAL_READ, jobs.apply.env.ZONEKEEPER_PERSONAL_EDIT\n');
    expect(out).toContain('could not place these lines in the workflow; add them by hand:\n  jobs.drift.env.ZONEKEEPER_PERSONAL_READ: ${{ secrets.ZONEKEEPER_PERSONAL_READ }}\n');
  });

  it('reports, not crashes, on a workflow it cannot read as YAML', async () => {
    const cwd = tmp();
    const file = join(mkdirp(cwd, '.github/workflows'), 'zonekeeper.yml');
    writeFileSync(file, 'jobs:\n  plan: [\n');
    const { code, out } = await call(['init', 'example.net'], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: fakeCloudflare(importable()).fetch, cwd });
    expect(code).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('jobs:\n  plan: [\n');
    expect(out).toContain('could not place these lines in the workflow; add them by hand:\n  jobs.plan.env.ZONEKEEPER_DEFAULT_READ');
    expect(out).toContain('gh secret set ZONEKEEPER_DEFAULT_READ\n');
  });

  it('leaves an existing workflow byte-identical when it has every credential', async () => {
    const cwd = tmp();
    const file = join(mkdirp(cwd, '.github/workflows'), 'zonekeeper.yml');
    const original = renderWorkflow({ zonesDir: 'zones', credentials: ['default'], actionSha: REF, actionVersion: '0.0.1', zones: ['example.net'] });
    writeFileSync(file, original);
    const { code, out } = await call(['init', 'example.net'], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: fakeCloudflare(importable()).fetch, cwd });
    expect(code).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(out).toContain('.github/workflows/zonekeeper.yml already has every credential\n');
  });

  it('regenerates the workflow for an existing zone file with --workflow, without a token', async () => {
    const cwd = tmp();
    cpSync(join(FIXTURES, 'zones', 'example.com.yaml'), join(mkdirp(cwd, 'zones'), 'example.com.yaml'));
    const file = join(mkdirp(cwd, '.github/workflows'), 'zonekeeper.yml');
    writeFileSync(file, 'old\n');
    const { code, out, err } = await call(['init', 'example.com', '--workflow', '--action-ref', REF], { cwd });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(readFileSync(file, 'utf8')).toContain('ZONEKEEPER_PERSONAL_READ');
    expect(out).not.toContain('gh secret set');
  });

  it('refuses a malformed --action-ref before writing anything', async () => {
    const cwd = tmp();
    const { code, err } = await call(['init', 'example.net', '--action-ref', 'v1'], { cwd });
    expect(code).toBe(1);
    expect(err).toBe('zonekeeper: --action-ref must be a full 40-character commit SHA, not "v1"\n');
    expect(existsSync(join(cwd, 'zones'))).toBe(false);
  });

  it('prints no setup when the import did not write a file', async () => {
    const cwd = tmp();
    const { code, out } = await call(['init', 'example.net'], { cwd });
    expect(code).toBe(1);
    expect(out).not.toContain('gh secret set');
  });

  it('prints the setup after the problems of a zone that breaks the rules', async () => {
    const cwd = tmp();
    const spf = live({ id: 'spf2', name: 'example.net', type: 'TXT', content: '"v=spf1 include:example.com -all"', proxied: undefined });
    const cf = fakeCloudflare(importable([spf]));
    const { code, out, err } = await call(['init', 'example.net', '--action-ref', REF], { env: { ZONEKEEPER_DEFAULT_READ: 'r' }, fetch: cf.fetch, cwd });
    expect(code).toBe(1);
    expect(err).toContain('SPF');
    expect(out).toContain('gh secret set ZONEKEEPER_DEFAULT_EDIT');
  });

  it('does not take --from-cf-dns', async () => {
    const { code, err } = await call(['init', 'example.com', '--from-cf-dns', 'x.yaml'], { cwd: tmp() });
    expect(code).toBe(1);
    expect(err).toMatch(/^zonekeeper init: Unknown option '--from-cf-dns'/);
  });

  it('needs exactly one zone', async () => {
    const { code, err } = await call(['init'], { cwd: tmp() });
    expect(code).toBe(1);
    expect(err).toBe('zonekeeper init: name exactly one zone\n');
  });
});
