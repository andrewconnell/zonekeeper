import { readFileSync } from 'node:fs';
import { isNode, LineCounter, parseDocument } from 'yaml';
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
   */
  locate(path: readonly PathSegment[]): Position;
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
      locate(path) {
        for (let depth = path.length; depth > 0; depth -= 1) {
          const node = doc.getIn(path.slice(0, depth), true);
          if (isNode(node) && node.range) return at(node.range[0]);
        }
        return { line: 1, column: 1 };
      },
    },
  };
}
