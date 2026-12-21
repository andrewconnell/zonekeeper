import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIX_HINT, REFERENCE_PATH, SCHEMA_PATH, renderZoneReference, slug } from './zone-reference.mts';

// A small schema shaped like the zone schema: a root object, a nested
// object, a $ref to a definition with conditional rules, and a branch
// that reshapes a nested object.
const schema = {
  title: 'Sample',
  description: 'A sample zone file.',
  type: 'object',
  required: ['zone', 'records'],
  properties: {
    zone: { type: 'string', minLength: 1, description: 'The zone name, such as example.com.' },
    checks: {
      type: 'object',
      description: 'Optional checks.',
      properties: {
        mail: { type: 'string', enum: ['present', 'none'], description: 'MX check.' },
      },
    },
    records: { type: 'array', minItems: 1, items: { $ref: '#/definitions/record' } },
  },
  definitions: {
    record: {
      type: 'object',
      description: 'One record.',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['A', 'MX', 'SVCB'] },
        content: { type: 'string', description: 'Pipe | inside.' },
        ttl: { type: 'integer', minimum: 1, maximum: 86400, default: 1, description: 'Seconds.' },
        managed: { type: 'boolean' },
        state: { type: 'string', enum: ['present', 'absent'] },
        data: {
          type: 'object',
          minProperties: 1,
          additionalProperties: { type: ['string', 'number'] },
          properties: { params: { description: 'SVCB only.' } },
        },
      },
      allOf: [
        {
          if: { properties: { type: { const: 'MX' } }, required: ['type'] },
          then: { required: ['content'] },
        },
        {
          if: { properties: { managed: { const: false } }, required: ['managed'] },
          then: { not: { properties: { state: { const: 'absent' } }, required: ['state'] } },
        },
        {
          if: { required: ['content'] },
          then: { properties: { type: { enum: ['A', 'MX'] } } },
        },
        {
          if: { properties: { type: { enum: ['SVCB'] } }, required: ['type'] },
          then: {
            properties: {
              data: {
                required: ['target'],
                additionalProperties: false,
                properties: {
                  target: { type: 'string', minLength: 1, description: 'Target name.' },
                  params: { $ref: '#/definitions/params' },
                },
              },
            },
          },
          else: { properties: { data: { not: { required: ['params'] } } } },
        },
      ],
    },
    params: {
      type: 'object',
      additionalProperties: false,
      properties: {
        alpn: { type: 'array', minItems: 1, items: { type: 'string', pattern: '^h[23]$' } },
        'no-default-alpn': { const: true },
      },
      patternProperties: { '^key(?:7|8)$': { type: 'string', description: 'Raw value.' } },
    },
  },
};

const out = renderZoneReference(schema);
const lines = out.split('\n');

function rowFor(name: string, after = 0): string {
  const found = lines.find((line, index) => index >= after && line.startsWith(`| \`${name}\` |`));
  assert.ok(found, `no table row for ${name}`);
  return found;
}

test('opens with the generated notice, one H1 and the schema description', () => {
  assert.match(lines[0]!, /^<!-- Generated from schema\/zone\.schema\.json by `npm run docs:zone-reference`\. Do not edit by hand\. -->$/);
  assert.equal(lines.filter((line) => /^# /.test(line)).length, 1);
  assert.ok(lines.includes('This file is generated from [`schema/zone.schema.json`](../schema/zone.schema.json) by `npm run docs:zone-reference`; do not edit it by hand.'));
  assert.ok(lines.includes('A sample zone file.'));
});

test('renders top-level keys with required markers', () => {
  assert.ok(lines.includes('## Top-level properties'));
  assert.equal(rowFor('zone'), '| `zone` | string | yes |  | The zone name, such as example.com. At least 1 character. |');
  assert.match(rowFor('checks'), /^\| `checks` \| object \| no \|/);
  assert.match(rowFor('records'), /^\| `records` \| array of \[`record`\]\(#record\) \| yes \|/);
});

test('renders a nested object in its own section', () => {
  const at = lines.indexOf('### `checks`');
  assert.ok(at > 0);
  assert.equal(rowFor('mail', at), '| `mail` | string | no |  | MX check. One of `present` or `none`. |');
});

test('renders enums, defaults, ranges and escapes pipes', () => {
  assert.equal(
    rowFor('type'),
    '| `type` | string | yes |  | One of `A`, `MX` or `SVCB`. |',
  );
  assert.equal(rowFor('ttl'), '| `ttl` | integer | no | `1` | Seconds. From 1 to 86400. |');
  assert.equal(rowFor('content'), '| `content` | string | conditional |  | Pipe \\| inside. |');
});

test('renders data with its catch-all key and the SVCB branch table', () => {
  const data = lines.indexOf('### `data`');
  assert.ok(data > 0);
  assert.equal(rowFor('params', data), '| `params` | any | no |  | SVCB only. |');
  assert.ok(lines.includes('| Any other key | string \\| number | no |  |  |'));
  const branch = lines.indexOf('### `data` when `type` is `SVCB`');
  assert.ok(branch > data);
  assert.equal(rowFor('target', branch), '| `target` | string | yes |  | Target name. At least 1 character. |');
  assert.equal(rowFor('params', branch), '| `params` | [`params`](#params) | no |  |  |');
});

test('puts conditional rules into words as a 1.-numbered list', () => {
  assert.ok(lines.includes('### Rules'));
  assert.ok(lines.includes('1. When `type` is `MX`: `content` is required.'));
  assert.ok(lines.includes('1. When `managed` is `false`: `state` must not be `absent`.'));
  assert.ok(lines.includes('1. When `content` is set: `type` must be `A` or `MX`.'));
  assert.ok(
    lines.includes(
      '1. When `type` is `SVCB`: `data.target` is required; `data` takes no other keys. ' +
        'See [`data` when `type` is `SVCB`](#data-when-type-is-svcb). Otherwise: `data.params` must not be set.',
    ),
  );
  assert.ok(!lines.some((line) => /^\d+\. /.test(line) && !line.startsWith('1. ')));
});

test('renders definitions with pattern properties and const types', () => {
  const at = lines.indexOf('## `params`');
  assert.ok(at > 0);
  assert.equal(
    rowFor('alpn', at),
    '| `alpn` | array of string | no |  | At least 1 item. Each item: matches `^h[23]$`. |',
  );
  assert.equal(rowFor('no-default-alpn', at), '| `no-default-alpn` | `true` | no |  |  |');
  assert.ok(lines.includes('| Any key matching `^key(?:7\\|8)$` | string | no |  | Raw value. |'));
});

test('says a rule it cannot parse rather than dropping it', () => {
  const odd = renderZoneReference({ definitions: { r: { type: 'object', allOf: [{ anyOf: [{}] }] } } });
  assert.ok(odd.includes('1. Must match `{"anyOf":[{}]}`.'));
});

test('has no trailing whitespace and ends with exactly one newline', () => {
  assert.ok(!lines.some((line) => /\s$/.test(line)));
  assert.ok(out.endsWith('\n') && !out.endsWith('\n\n'));
});

test('rejects a schema that is not an object', () => {
  assert.throws(() => renderZoneReference([]), /must be a JSON object/);
});

test('slugs headings the way GitHub anchors them', () => {
  assert.equal(slug('`data` when `type` is `SVCB` or `HTTPS`'), 'data-when-type-is-svcb-or-https');
  assert.equal(slug('`svcParams`'), 'svcparams');
});

test('docs/zone-file-reference.md matches the schema', () => {
  const rendered = renderZoneReference(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as unknown);
  const committed = readFileSync(REFERENCE_PATH, 'utf8');
  assert.ok(committed === rendered, FIX_HINT);
});
