// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { Setting } from './spec.js';

type Made = NonNullable<Setting['generate']>;

const hex = '0123456789abcdef';
const alnum = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const alphabets = {
  alnum, 'alnum-symbols': alnum + '!#%+,-.:=?@^_~', 'hex-lower': hex, base64url: alnum + '-_',
} as const;

/** Number of characters of a generated value, or `open` when it is not fixed. Undefined when nobody can know it. */
export function lengthOf({ kind, bytes = 32, length = 32, keypair }: Made): number | 'open' | undefined {
  switch (kind) {
    case 'base64': return bytes === null ? undefined : 4 * Math.ceil(bytes / 3);
    case 'hex': return bytes === null ? undefined : 2 * bytes;
    case 'chars': return length ?? undefined;
    case 'uuid': return 36;
    case 'keypair':
      if (keypair === null || keypair?.format === null) return undefined;
      return keypair?.format === 'base64url-raw' ? 43 : 'open';
    default: return undefined;
  }
}

/**
 * Three values as they could be generated. They are always the same, and between them they start with a small letter, a
 * capital letter and a digit as far as the kind has them. Empty when the number of characters is not fixed.
 */
export function samplesOf(made: Made): string[] {
  const { kind, alphabet = 'alnum' } = made;
  const length = lengthOf(made);
  if (!kind || typeof length !== 'number' || kind === 'chars' && alphabet === null) return [];
  const letters = { base64: alnum + '+/', chars: alphabets[alphabet ?? 'alnum'], hex, keypair: alphabets.base64url, uuid: hex }[kind];
  const starts = letters.length > 16 ? [0, 26, 52] : [0, 10, 5];
  return starts.map(start => {
    const text = Array.from({ length }, (_, at) => letters[(start + 5 * at) % letters.length]!);
    if (kind === 'uuid') {
      for (const at of [8, 13, 18, 23]) text[at] = '-';
      text[14] = '4';
      text[19] = hex[8 + start % 4]!;
    } else if (kind === 'base64' || kind === 'keypair') {
      // The last letter has bits that are not used, they are zero. A key has 32 bytes and no `=` at its end.
      const isKey = kind === 'keypair';
      const unused = (3 - (isKey ? 32 : made.bytes ?? 32) % 3) % 3;
      const last = length - (isKey ? 0 : unused) - 1;
      const step = [1, 4, 16][unused]!;
      text[last] = letters[Math.floor(letters.indexOf(text[last]!) / step) * step]!;
      text.fill('=', last + 1);
    }
    return text.join('');
  });
}

/**
 * Whether a regular expression looks ahead or back, or repeats what it found before. An engine that always ends in good
 * time cannot do that.
 */
export function looksAround(pattern: string): boolean {
  let inClass = false;
  for (let at = 0; at < pattern.length; at++) {
    const letter = pattern[at]!;
    if (letter === '\\') {
      at++;
      if (/^[1-9k]$/.test(pattern[at] ?? '')) return true;
    } else if (inClass) {
      inClass = letter !== ']';
    } else if (letter === '[') {
      inClass = true;
      if (pattern[at + 1] === '^') at++;
      if (pattern[at + 1] === ']') at++;
    } else if (letter === '(' && /^\?(<?[=!]|>)/.test(pattern.slice(at + 1, at + 4))) {
      return true;
    }
  }
  return false;
}
