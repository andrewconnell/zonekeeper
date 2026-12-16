import { CST, Parser, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml';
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

type Item = CST.CollectionItem;
type Collection = CST.BlockMap | CST.BlockSequence | CST.FlowCollection;

// a valid zone file: every key is a scalar
const keyOf = (item: Item) => CST.resolveAsScalar(item.key as CST.FlowScalar)!.value;
const find = (collection: Collection, key: string) => collection.items.find((item) => keyOf(item) === key)!;

/** Index just past the last newline token, or 0: where the item's own indentation starts. */
function afterLastNewline(tokens: readonly CST.SourceToken[]): number {
  let at = 0;
  tokens.forEach((token, index) => {
    if (token.type === 'newline') at = index + 1;
  });
  return at;
}

/**
 * Flip one record in the token stream: `managed` becomes true and the
 * `protected` pair goes, with the comment lines above it and any comment
 * beside it moved onto `managed`. Every other token keeps its source.
 */
function flip(record: Collection): void {
  // reason: the CST item types are a union indexOf will not accept
  const items = record.items as Item[];
  const managed = find(record, 'managed');
  const reason = find(record, 'protected');
  CST.setScalarValue(managed.value!, 'true');

  const end = (reason.value as CST.FlowScalar).end ?? [];
  const index = items.indexOf(reason);
  items.splice(index, 1);
  const next = items[index];

  if (record.type === 'flow-collection') {
    // the space before a closing brace rides on the last value
    const previous = items[index - 1]?.value as CST.FlowScalar | undefined;
    if (previous) previous.end = [...(previous.end ?? []), ...end];
    // the next key takes the first place: drop its separator (a record
    // always has more keys than protected)
    else next!.start = next.start.filter((t) => t.type !== 'comma' && t.type !== 'space');
    return;
  }

  // comment lines above the reason go above managed; when managed is
  // the record's first key, on the line below it instead
  const above = reason.start.slice(0, afterLastNewline(reason.start));
  // the next key takes the first place, right after the "- ": drop the
  // indentation it had as a later key
  if (index === 0 && next && afterLastNewline(next.start) === 0) next.start = [];
  const host = managed.start.length > 0 ? managed : items[items.indexOf(managed) + 1]!;
  host.start.splice(afterLastNewline(host.start), 0, ...above);

  // a comment beside the reason, with the space before it
  const beside = end.slice(0, end.findIndex((t) => t.type === 'newline'));
  if (beside.some((t) => t.type === 'comment')) {
    const managedEnd = (managed.value as CST.FlowScalar).end!;
    managedEnd.splice(managedEnd.findIndex((t) => t.type === 'newline'), 0, ...beside);
  }
}

/**
 * Hand protected records to Zonekeeper: `managed: true`, `protected`
 * removed. With no selectors, only records still carrying the generic
 * import reason; with selectors, every protected record matching all of
 * them. Edits the file's tokens, so every byte of everything else stays
 * as the user wrote it. The text must already be a valid zone file.
 */
export function promoteText(text: string, zone: string, selectors: Selectors): PromoteResult {
  // a valid zone file: records is a list of maps
  const records = parseDocument(text).get('records', true) as YAMLSeq<YAMLMap>;
  const tokens = [...new Parser().parse(text)];
  const doc = tokens.find((token): token is CST.Document => token.type === 'document')!;
  const list = find(doc.value as CST.BlockMap, 'records').value as Collection;

  const wantName = selectors.name === undefined ? undefined : fqdn(selectors.name.toLowerCase(), zone);
  const wantType = selectors.type?.toUpperCase();
  const generic = selectors.name === undefined && selectors.type === undefined;
  const flipped: PromoteResult['flipped'] = [];

  records.items.forEach((item, index) => {
    const plain = item.toJSON() as Record<string, unknown>;
    if (plain.managed !== false) return;
    const name = String(plain.name);
    const type = String(plain.type);
    if (generic && plain.protected !== GENERIC_REASON) return;
    if (wantName !== undefined && fqdn(name.toLowerCase(), zone) !== wantName) return;
    if (wantType !== undefined && type !== wantType) return;

    flip(list.items[index]!.value as Collection);
    flipped.push({
      label: `${type} ${name}`,
      value: plain.content === undefined ? JSON.stringify(plain.data) : String(plain.content),
    });
  });
  return { text: tokens.map((token) => CST.stringify(token)).join(''), flipped };
}
