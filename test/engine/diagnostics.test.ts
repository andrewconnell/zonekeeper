import { describe, expect, it } from 'vitest';
import { formatDiagnostic, githubAnnotation } from '../../src/engine/diagnostics.ts';

const diagnostic = {
  file: 'zones/example.com.yaml',
  line: 12,
  column: 5,
  message: 'records[3]: must have required property \'priority\'',
};

describe('formatDiagnostic', () => {
  it('prints file:line:column: message', () => {
    expect(formatDiagnostic(diagnostic)).toBe(
      "zones/example.com.yaml:12:5: records[3]: must have required property 'priority'",
    );
  });
});

describe('githubAnnotation', () => {
  it('writes an ::error workflow command with file, line and column', () => {
    expect(githubAnnotation(diagnostic)).toBe(
      "::error file=zones/example.com.yaml,line=12,col=5::records[3]: must have required property 'priority'",
    );
  });

  it('escapes the message so a newline or percent cannot end the command', () => {
    const line = githubAnnotation({ ...diagnostic, message: '100% wrong\r\nsecond line' });
    expect(line).toBe('::error file=zones/example.com.yaml,line=12,col=5::100%25 wrong%0D%0Asecond line');
  });

  it('escapes the file property so a comma or colon cannot add a property', () => {
    const line = githubAnnotation({ ...diagnostic, file: 'a,b:c%.yaml' });
    expect(line).toMatch(/^::error file=a%2Cb%3Ac%25\.yaml,line=12,col=5::/);
  });
});
