/**
 * RFC 9460 SvcParams for SVCB and HTTPS records.
 *
 * Zone files declare them as structured `params`; Cloudflare's API holds
 * them as one `data.value` string in its own variant of the presentation
 * format, where every value is quoted and an ALPN list is quoted twice:
 * `alpn="\"h2,h3\"" port="443"`. That string publishes as
 * `alpn="h2,h3" port=443`. This module converts between the two and gives
 * the form the diff compares.
 */

/** A list, a port, `true` for a key that takes no value, or a raw string. */
export type SvcParamValue = string | number | true | string[];
export type SvcParams = Record<string, SvcParamValue>;

/** Registered keys by key number (RFC 9460 section 14.3.2). */
const REGISTERED = ['mandatory', 'alpn', 'no-default-alpn', 'port', 'ipv4hint', 'ech', 'ipv6hint'];
const LISTS = new Set(['mandatory', 'alpn', 'ipv4hint', 'ipv6hint']);

/** `alpn` -> 1, `key65000` -> 65000; any other name sorts last. */
function keyNumber(key: string): number {
  const registered = REGISTERED.indexOf(key);
  if (registered >= 0) return registered;
  const numbered = /^key(\d+)$/.exec(key);
  return numbered ? Number(numbered[1]) : Number.MAX_SAFE_INTEGER;
}

/** `key3` -> `port`; every other name as written. */
function keyName(key: string): string {
  const numbered = /^key(\d+)$/.exec(key);
  const name = numbered ? REGISTERED[Number(numbered[1])] : undefined;
  return name ?? key;
}

/** Split the presentation string into key and (unescaped) value pairs. */
function tokens(value: string): Array<[string, string | undefined]> {
  const pairs: Array<[string, string | undefined]> = [];
  let at = 0;
  const readValue = (): string => {
    let out = '';
    const quoted = value[at] === '"';
    if (quoted) at += 1;
    while (at < value.length) {
      const char = value[at]!;
      if (quoted ? char === '"' : /\s/.test(char)) break;
      if (char === '\\' && at + 1 < value.length) {
        out += value[at + 1];
        at += 2;
        continue;
      }
      out += char;
      at += 1;
    }
    if (quoted) at += 1;
    return out;
  };
  while (at < value.length) {
    if (/\s/.test(value[at]!)) {
      at += 1;
      continue;
    }
    let key = '';
    while (at < value.length && value[at] !== '=' && !/\s/.test(value[at]!)) key += value[at++];
    if (value[at] === '=') {
      at += 1;
      pairs.push([key, readValue()]);
    } else {
      pairs.push([key, undefined]);
    }
  }
  return pairs;
}

/** Strip one pair of literal quotes: the second layer Cloudflare puts on an ALPN list. */
function stripQuotes(text: string): string {
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
}

/**
 * Parse a `data.value` string, in Cloudflare's form or plain RFC 9460
 * presentation format, into params. Never throws: a value it cannot
 * interpret is kept as written, so it shows up as a difference.
 */
export function parseSvcParams(value: string): SvcParams {
  const params: SvcParams = {};
  for (const [rawKey, raw] of tokens(value)) {
    const key = keyName(rawKey);
    if (raw === undefined) {
      params[key] = true;
      continue;
    }
    if (LISTS.has(key)) {
      params[key] = stripQuotes(raw)
        .split(',').map((item) => item.trim()).filter((item) => item !== '');
    } else if (key === 'port' && /^\d+$/.test(stripQuotes(raw))) {
      params[key] = Number(stripQuotes(raw));
    } else {
      params[key] = raw;
    }
  }
  return params;
}

function quote(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/**
 * Render params as the `data.value` string Cloudflare's API accepts, in
 * key-number order. The ALPN form is the one verified to publish
 * correctly.
 */
export function renderSvcParams(params: SvcParams): string {
  return Object.keys(params)
    .sort((a, b) => keyNumber(a) - keyNumber(b) || a.localeCompare(b))
    .map((key) => {
      const value = params[key]!;
      if (value === true) return key;
      if (Array.isArray(value)) {
        const list = value.join(',');
        return `${key}=${quote(key === 'alpn' ? `"${list}"` : list)}`;
      }
      return `${key}=${quote(String(value))}`;
    })
    .join(' ');
}

/** Key-sorted JSON: key order and formatting drop out, list order stays. */
export function canonicalSvcParams(params: SvcParams): string {
  return JSON.stringify(
    Object.keys(params)
      .sort()
      .map((key) => [key, params[key]]),
  );
}
