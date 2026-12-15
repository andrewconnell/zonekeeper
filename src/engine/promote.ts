import { isScalar, parseDocument, type Pair, type Scalar, type YAMLMap, type YAMLSeq } from 'yaml';
import { fqdn } from './normalize.ts';
import { GENERIC_REASON } from './recognize.ts';

export interface Selectors {
  /** Zone-file form: '@', 'www'. A fully-qualified name also matches. */
  name?: string;
  type?: string;
}

export interface PromoteResult {
  text: string;
  /** What was handed over, in file order: `TYPE name` and its value. */
  flipped: Array<{ label: string; value: string }>;
}

function pairOf(record: YAMLMap, key: string): Pair<Scalar, Scalar> | undefined {
  return record.items.find((item) => isScalar(item.key) && item.key.value === key) as
    | Pair<Scalar, Scalar>
    | undefined;
}

function join(first: string | null | undefined, second: string | null | undefined): string | undefined {
  const parts = [first, second].filter((part): part is string => typeof part === 'string' && part !== '');
  return parts.length > 0 ? parts.join('\n') : undefined;
}

/**
 * Hand protected records to Zonekeeper: `managed: true`, `protected`
 * removed. With no selectors, only records still carrying the generic
 * import reason; with selectors, every protected record matching all of
 * them. Edits the parsed document, so every comment and the layout of
 * everything else stay as they were. The text must already be a valid
 * zone file.
 */
export function promoteText(text: string, zone: string, selectors: Selectors): PromoteResult {
  const doc = parseDocument(text);
  // a valid zone file: records is a list of maps
  const records = doc.get('records', true) as YAMLSeq<YAMLMap>;
  const wantName = selectors.name === undefined ? undefined : fqdn(selectors.name.toLowerCase(), zone);
  const wantType = selectors.type?.toUpperCase();
  const generic = selectors.name === undefined && selectors.type === undefined;
  const flipped: PromoteResult['flipped'] = [];

  for (const item of records.items) {
    const plain = item.toJSON() as Record<string, unknown>;
    if (plain.managed !== false) continue;
    const name = String(plain.name);
    const type = String(plain.type);
    if (generic && plain.protected !== GENERIC_REASON) continue;
    if (wantName !== undefined && fqdn(name.toLowerCase(), zone) !== wantName) continue;
    if (wantType !== undefined && type !== wantType) continue;

    const managed = pairOf(item, 'managed')!;
    const reason = pairOf(item, 'protected')!;
    managed.value!.value = true;
    managed.key!.commentBefore = join(managed.key!.commentBefore, reason.key!.commentBefore);
    managed.value!.comment = join(managed.value!.comment, reason.value!.comment);
    item.items.splice(item.items.indexOf(reason), 1);
    flipped.push({
      label: `${type} ${name}`,
      value: plain.content === undefined ? JSON.stringify(plain.data) : String(plain.content),
    });
  }
  return { text: flipped.length > 0 ? doc.toString({ lineWidth: 0 }) : text, flipped };
}
