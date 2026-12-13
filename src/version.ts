import { readFileSync } from 'node:fs';

// The root package.json sits one level above both src/ and dist/, so
// the same relative URL works from source and from the build.
export function packageVersion(): string {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  return (pkg as { version: string }).version;
}
