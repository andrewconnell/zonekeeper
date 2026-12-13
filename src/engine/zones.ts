import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Diagnostic } from './diagnostics.ts';
import type { ZoneFile } from './types.ts';
import { validateZone } from './validate.ts';
import { loadZoneFile, type LoadedZone } from './zone-file.ts';

export interface ZoneEntry {
  loaded: LoadedZone;
  /** Validated: safe to plan and apply. */
  zone: ZoneFile;
}

export interface ZonesResult {
  /** Zones that passed every check. */
  zones: ZoneEntry[];
  /** Located problems in zone files. */
  diagnostics: Diagnostic[];
  /** Problems with no place in a file: a missing folder or zone file. */
  errors: string[];
}

const EXTENSION = '.yaml';

/**
 * Load and validate the zone files in `dir`: every `<zone>.yaml`, or
 * only the named zones. A file's `zone:` must match its name, so the
 * file a reviewer opens is the zone that changes.
 */
export function loadZones(dir: string, names: readonly string[] = []): ZonesResult {
  const result: ZonesResult = { zones: [], diagnostics: [], errors: [] };

  let available: string[];
  try {
    available = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith(EXTENSION))
      .map((entry) => entry.name.slice(0, -EXTENSION.length))
      .sort();
  } catch {
    result.errors.push(`no zones folder at ${dir}`);
    return result;
  }

  const wanted = names.length > 0 ? [...new Set(names)] : available;
  if (wanted.length === 0) result.errors.push(`no zone files (*${EXTENSION}) in ${dir}`);

  for (const name of wanted) {
    const file = join(dir, `${name}${EXTENSION}`);
    if (!available.includes(name)) {
      result.errors.push(`no zone file for ${name}: expected ${file}`);
      continue;
    }
    let outcome: ReturnType<typeof loadZoneFile>;
    try {
      outcome = loadZoneFile(file);
    } catch (error) {
      result.errors.push((error as Error).message);
      continue;
    }
    if (!outcome.ok) {
      result.diagnostics.push(...outcome.diagnostics);
      continue;
    }
    const diagnostics = validateZone(outcome.zone);
    const zone = outcome.zone.data as ZoneFile;
    if (diagnostics.length === 0 && zone.zone !== basename(file, EXTENSION)) {
      diagnostics.push({
        file,
        ...outcome.zone.locate(['zone']),
        message: `zone: ${zone.zone} does not match the file name; expected ${name}`,
      });
    }
    if (diagnostics.length > 0) result.diagnostics.push(...diagnostics);
    else result.zones.push({ loaded: outcome.zone, zone });
  }
  return result;
}
