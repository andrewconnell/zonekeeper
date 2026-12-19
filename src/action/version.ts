import { readFileSync } from 'node:fs';

/**
 * The Action's version, read when it runs. The runner checks out the
 * whole repository at the pinned commit, and package.json sits two levels
 * above both src/action/ and dist/action/. The bundle must not embed the
 * version: release-please bumps package.json without rebuilding dist/.
 */
export function actionVersion(): string {
  const pkg: unknown = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  return (pkg as { version: string }).version;
}
