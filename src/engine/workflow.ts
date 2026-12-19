import { createHash } from 'node:crypto';
import { isMap, parseDocument, type YAMLMap } from 'yaml';
import { credentialEnv, type TokenMode } from './credentials.ts';

export const WORKFLOW_PATH = '.github/workflows/zonekeeper.yml';
export const APPLY_ENVIRONMENT = 'zonekeeper-apply';

// Pinned as this repo pins them; Dependabot keeps the consumer's copy current.
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const UPLOAD = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2';

/** Which token each job holds: the edit token is on apply alone. */
const JOB_MODES: [job: string, mode: TokenMode][] = [
  ['plan', 'read'],
  ['apply', 'edit'],
  ['drift', 'read'],
];

export interface WorkflowOptions {
  zonesDir: string;
  credentials: string[];
  actionSha: string;
  actionVersion: string;
  /** The zone names: they pick the schedule, so many repos do not drift-check at once. */
  zones: string[];
}

const secret = (name: string) => `\${{ secrets.${name} }}`;

function envBlock(credentials: string[], mode: TokenMode): string {
  return [...new Set(credentials)]
    .sort()
    .map((c) => `      ${credentialEnv(c, mode)}: ${secret(credentialEnv(c, mode))}`)
    .join('\n');
}

/** A daily minute and hour that depend only on the zone names. */
function schedule(zones: string[]): string {
  const hash = createHash('sha256').update([...zones].sort().join('\n')).digest();
  return `${hash.readUInt16BE(0) % 60} ${hash.readUInt16BE(2) % 24} * * *`;
}

/**
 * The workflow `init` writes: a plan job on pull requests (read token), an
 * apply job on main (edit token, in its own environment), and a daily drift
 * job (read token). Each job declares its own permissions and secrets.
 */
export function renderWorkflow(opts: WorkflowOptions): string {
  const paths = `      - '${opts.zonesDir}/**'\n      - '${WORKFLOW_PATH}'`;
  const zonekeeper = `andrewconnell/zonekeeper@${opts.actionSha} # v${opts.actionVersion}`;
  const checkout = `      - name: Check out the zone files
        uses: ${CHECKOUT}
        with:
          persist-credentials: false`;
  return `# Zonekeeper: cautious DNS-as-code for Cloudflare.
# Plans DNS changes on pull requests, applies the reviewed plan when it
# merges to main, and reports drift daily. Written by \`zonekeeper init\`;
# this file is yours to edit. https://github.com/andrewconnell/zonekeeper
name: zonekeeper

on:
  pull_request:
    paths:
${paths}
  push:
    branches:
      - main
    paths:
${paths}
  schedule:
    - cron: '${schedule(opts.zones)}'
  workflow_dispatch:
    inputs:
      allow-unreviewed:
        description: Apply the current plan without a reviewed pull request (break-glass)
        type: boolean
        default: false

permissions:
  contents: read

jobs:
  # the plan, as a comment on the pull request; read token only
  plan:
    name: Plan
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: read
      pull-requests: write
    concurrency:
      group: zonekeeper-plan-\${{ github.event.pull_request.number }}
      cancel-in-progress: true
    env:
${envBlock(opts.credentials, 'read')}
    steps:
${checkout}

      - name: Plan
        uses: ${zonekeeper}
        with:
          command: plan
          zones: ${opts.zonesDir}

  # the reviewed plan, applied on main; the only job with the edit token.
  # Keep the edit secrets in the ${APPLY_ENVIRONMENT} environment, limited
  # to main, so no other branch can reach them.
  apply:
    name: Apply
    if: >-
      github.ref == 'refs/heads/main' &&
      (github.event_name == 'push' ||
      (github.event_name == 'workflow_dispatch' && inputs.allow-unreviewed))
    runs-on: ubuntu-latest
    timeout-minutes: 15
    environment: ${APPLY_ENVIRONMENT}
    permissions:
      contents: read
      pull-requests: read
    concurrency:
      group: zonekeeper-apply
      cancel-in-progress: false
    env:
${envBlock(opts.credentials, 'edit')}
    steps:
${checkout}

      - name: Apply
        id: apply
        uses: ${zonekeeper}
        with:
          command: apply
          zones: ${opts.zonesDir}
          allow-unreviewed: \${{ inputs.allow-unreviewed || false }}

      - name: Keep the pre-apply snapshots
        if: always() && steps.apply.outputs.snapshot-dir != ''
        uses: ${UPLOAD}
        with:
          name: zonekeeper-snapshots-\${{ github.run_id }}-\${{ github.run_attempt }}
          path: \${{ steps.apply.outputs.snapshot-dir }}
          retention-days: 90

  # daily: one issue per drifting zone; read token only
  drift:
    name: Drift
    if: >-
      github.event_name == 'schedule' ||
      (github.event_name == 'workflow_dispatch' && !inputs.allow-unreviewed)
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: read
      issues: write
    env:
${envBlock(opts.credentials, 'read')}
    steps:
${checkout}

      - name: Report drift
        uses: ${zonekeeper}
        with:
          command: drift
          zones: ${opts.zonesDir}
`;
}

export interface EnvEdit {
  text: string;
  /** `jobs.<job>.env.<NAME>` for each line added. */
  added: string[];
  /** `jobs.<job>.env.<NAME>: ${{ secrets.<NAME> }}` for each line whose job is gone. */
  unplaced: string[];
}

/**
 * Add the env lines an existing workflow lacks for `credentials`, editing
 * the YAML document so comments survive. A job renamed or removed by the
 * user, an env that is not a map, or a file that is not valid YAML cannot
 * be edited safely: the new lines are returned for the user to place.
 */
export function addCredentialEnv(text: string, credentials: string[]): EnvEdit {
  const doc = parseDocument(text);
  const added: string[] = [];
  const unplaced: string[] = [];
  for (const [job, mode] of JOB_MODES) {
    const node = doc.errors.length === 0 ? doc.getIn(['jobs', job]) : undefined;
    const env = isMap(node) ? (node as YAMLMap).get('env', true) : undefined;
    // a job with no env gets one; an env that is not a map (an empty
    // `env:` left behind, or an expression) cannot be edited safely
    const editable = isMap(node) && (env === undefined || isMap(env));
    for (const credential of [...new Set(credentials)].sort()) {
      const name = credentialEnv(credential, mode);
      if (!editable) {
        // a renamed job already holds the credentials it had; only a name
        // the workflow has never seen needs placing by hand
        if (!text.includes(name)) unplaced.push(`jobs.${job}.env.${name}: ${secret(name)}`);
        continue;
      }
      if (!(node as YAMLMap).hasIn(['env', name])) {
        doc.setIn(['jobs', job, 'env', name], secret(name));
        added.push(`jobs.${job}.env.${name}`);
      }
    }
  }
  return { text: added.length > 0 ? doc.toString({ lineWidth: 0 }) : text, added, unplaced };
}
