import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Issue #2: every Cloudflare API call goes through one internal module,
// so a second provider stays possible. Nothing else under src/ may name
// the API host or call fetch.

const SRC = join(import.meta.dirname, '..', '..', 'src');
const ALLOWED = 'engine/cloudflare.ts';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

describe('the Cloudflare boundary', () => {
  it('keeps the API host and fetch inside src/engine/cloudflare.ts', () => {
    const offenders = sources(SRC)
      .map((file) => relative(SRC, file))
      .filter((file) => file !== ALLOWED)
      .filter((file) => /api\.cloudflare\.com|\bfetch\(/.test(readFileSync(join(SRC, file), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('still finds the client, so the check is not vacuous', () => {
    const client = readFileSync(join(SRC, ALLOWED), 'utf8');
    expect(client).toMatch(/api\.cloudflare\.com/);
  });
});
