import { describe, expect, it } from 'vitest';
import { credentialEnv, readToken } from '../../src/engine/credentials.ts';

describe('credentialEnv', () => {
  it('upper-cases the name and turns - into _', () => {
    expect(credentialEnv('personal', 'read')).toBe('ZONEKEEPER_PERSONAL_READ');
    expect(credentialEnv('side-project-2', 'edit')).toBe('ZONEKEEPER_SIDE_PROJECT_2_EDIT');
  });
});

describe('readToken', () => {
  it('reads the variable for the credential and mode', () => {
    expect(readToken({ ZONEKEEPER_PERSONAL_READ: 'r', ZONEKEEPER_PERSONAL_EDIT: 'e' }, 'personal', 'edit')).toBe('e');
  });

  it('names the missing variable and what it is for', () => {
    expect(() => readToken({}, 'personal', 'read')).toThrow(
      'ZONEKEEPER_PERSONAL_READ is not set: it holds the read token for credential "personal"',
    );
  });

  it('treats an empty variable as missing', () => {
    expect(() => readToken({ ZONEKEEPER_PERSONAL_EDIT: '' }, 'personal', 'edit')).toThrow(
      /ZONEKEEPER_PERSONAL_EDIT is not set/,
    );
  });

  it('rejects a token with surrounding whitespace, naming the variable', () => {
    expect(() => readToken({ ZONEKEEPER_PERSONAL_READ: 'secret\n' }, 'personal', 'read')).toThrow(
      'ZONEKEEPER_PERSONAL_READ has leading or trailing whitespace: a pasted secret often ends in a newline',
    );
  });
});
