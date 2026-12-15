import { readFileSync } from 'node:fs';
import { isMap, isNode, isScalar, LineCounter, parseDocument } from 'yaml';
import type { Diagnostic, Position } from './diagnostics.ts';

export type PathSegment = string | number;

/** A parsed zone file that can say where any part of it came from. */
export interface LoadedZone {
  file: string;
  /** Parsed YAML. Unvalidated: narrow it with validateZone first. */
  data: unknown;
  /**
   * Line and column of the node at `path`, or of its nearest existing
   * ancestor when the path names something missing (a required key).
   * With `key`, the last segment's key rather than its value: a value
   * that is a block starts on the line after its key.
   */
  locate(path: readonly PathSegment[], options?: { key?: boolean }): Position;
}

export type LoadResult = { ok: true; zone: LoadedZone } | { ok: false; diagnostics: Diagnostic[] };

/**
 * Read and parse a zone file. An unreadable file throws with its path; a
 * YAML syntax error comes back as diagnostics with line and column.
 */
export function loadZoneFile(file: string): LoadResult {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (cause) {
    throw new Error(`cannot read zone file at ${file}`, { cause });
  }
  return parseZoneText(raw, file);
}

/**
 * Parse zone file text as if it had been read from `file`, so a file
 * can be checked before it is written.
 */
export function parseZoneText(raw: string, file: string): LoadResult {
  const lineCounter = new LineCounter();
  const doc = parseDocument(raw, { lineCounter });
  const at = (offset: number): Position => {
    const { line, col } = lineCounter.linePos(offset);
    return { line, column: col };
  };

  if (doc.errors.length > 0) {
    return {
      ok: false,
      diagnostics: doc.errors.map((error) => ({
        file,
        ...at(error.pos[0]),
        // the parser appends "at line N, column M:" and a code excerpt;
        // the diagnostic carries the position itself
        message: error.message.replace(/ at line \d+, column \d+:[\s\S]*$/, ''),
      })),
    };
  }

  return {
    ok: true,
    zone: {
      file,
      data: doc.toJS(),
      locate(path, options = {}) {
        if (options.key) {
          const parent = path.length > 1 ? doc.getIn(path.slice(0, -1), true) : doc.contents;
          const pair = isMap(parent)
            ? parent.items.find((item) => isScalar(item.key) && item.key.value === path.at(-1))
            : undefined;
          if (isNode(pair?.key) && pair.key.range) return at(pair.key.range[0]);
        }
        for (let depth = path.length; depth > 0; depth -= 1) {
          const node = doc.getIn(path.slice(0, depth), true);
          if (isNode(node) && node.range) return at(node.range[0]);
        }
        return { line: 1, column: 1 };
      },
    },
  };
}
