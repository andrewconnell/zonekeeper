import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';

/**
 * What the Action needs from the Actions runner, injectable so tests run
 * without one: the environment, `fetch`, the working directory, the log,
 * the job summary and step outputs.
 */
export interface Runtime {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  cwd: string;
  log(s: string): void;
  /** One line, shown as an error annotation on the run. */
  error(s: string): void;
  summary(markdown: string): void;
  output(name: string, value: string): void;
}

/**
 * An input as the runner passes it: `INPUT_` plus the name upper-cased,
 * dashes kept (`allow-unreviewed` is `INPUT_ALLOW-UNREVIEWED`).
 */
export function input(env: Record<string, string | undefined>, name: string): string {
  return (env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
}

/** The real runtime. Outside Actions the summary and outputs are dropped. */
export function actionsRuntime(env: Record<string, string | undefined> = process.env): Runtime {
  const append = (file: string | undefined, text: string) => {
    if (file) appendFileSync(file, text, 'utf8');
  };
  return {
    env,
    fetch: globalThis.fetch,
    cwd: process.cwd(),
    log: (s) => process.stdout.write(s),
    error: (s) => process.stdout.write(`::error::${s}\n`),
    summary: (markdown) => append(env.GITHUB_STEP_SUMMARY, markdown),
    output: (name, value) => {
      const delimiter = `zk_${randomBytes(8).toString('hex')}`;
      append(env.GITHUB_OUTPUT, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
    },
  };
}
