export type TokenMode = 'read' | 'edit';

/**
 * The environment variable that holds a credential's token. A credential
 * names a token pair, not an account: one Cloudflare token can span zones
 * in several accounts, so each zone file names the pair it uses.
 */
export function credentialEnv(name: string, mode: TokenMode): string {
  return `ZONEKEEPER_${name.toUpperCase().replaceAll('-', '_')}_${mode.toUpperCase()}`;
}

/** The token, or an error that names the missing variable. */
export function readToken(
  env: Record<string, string | undefined>,
  name: string,
  mode: TokenMode,
): string {
  const variable = credentialEnv(name, mode);
  const value = env[variable];
  if (!value) {
    throw new Error(`${variable} is not set: it holds the ${mode} token for credential "${name}"`);
  }
  if (value !== value.trim()) {
    throw new Error(
      `${variable} has leading or trailing whitespace: a pasted secret often ends in a newline`,
    );
  }
  return value;
}
