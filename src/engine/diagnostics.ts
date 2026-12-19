/** Where in a document something is, 1-based. */
export interface Position {
  line: number;
  column: number;
}

/** One problem with a zone file, located in it. */
export interface Diagnostic extends Position {
  file: string;
  message: string;
}

/** `file:line:column: message`, the form editors and terminals link. */
export function formatDiagnostic(d: Diagnostic): string {
  return `${d.file}:${d.line}:${d.column}: ${d.message}`;
}

// Escaping as @actions/core does it: an unescaped newline would end the
// command, and in a property a comma or colon would start another.
const escapeData = (s: string) =>
  s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = (s: string) =>
  escapeData(s).replaceAll(':', '%3A').replaceAll(',', '%2C');

/** A GitHub Actions `::error` workflow command, shown on the file in the PR. */
export function githubAnnotation(d: Diagnostic): string {
  return `::error file=${escapeProperty(d.file)},line=${d.line},col=${d.column}::${escapeData(d.message)}`;
}

/** A GitHub Actions `::warning` workflow command on a whole file: advice, not a failure. */
export function githubWarning(file: string, message: string): string {
  return `::warning file=${escapeProperty(file)}::${escapeData(message)}`;
}
