// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export type PathDecision =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly code: 'bad_path' };

export const refused = Object.freeze({ ok: false, code: 'bad_path' } as const);

// A zero byte, a backslash and an escape that would need a second decoding.
const hidden = /%00|%5C|%25[0-9A-Fa-f]{2}/;
// A dot segment that only appears after decoding, or that some servers see before a path parameter.
const dotSegment = /(?:^|%2F)\.\.?(?:$|;|%3B|%2F)/;

function decodeUnreserved(segment: string): string {
  return segment.replace(/%[0-9A-Fa-f]{2}/g, escape => {
    const character = String.fromCharCode(Number.parseInt(escape.slice(1), 16));
    return /[A-Za-z0-9._~-]/.test(character) ? character : escape.toUpperCase();
  });
}

/**
 * Bring the path of a request, without its query, to the one form that is decided on and forwarded.
 * Raw characters outside printable ASCII, a query and a fragment are refused.
 */
export function normalizePath(raw: string): PathDecision {
  if (typeof raw !== 'string' || !/^\/[!-~]*$/.test(raw) || /[\\?#]|%(?![0-9A-Fa-f]{2})/.test(raw)) return refused;
  const segments: string[] = [];
  const parts = raw.slice(1).split('/');
  for (const [index, part] of parts.entries()) {
    if (part === '.' || part === '..') {
      if (part === '..' && segments.pop() === undefined) return refused;
      if (index === parts.length - 1) segments.push('');
      continue;
    }
    const segment = decodeUnreserved(part);
    if (hidden.test(segment) || dotSegment.test(segment)) return refused;
    segments.push(segment);
  }
  return Object.freeze({ ok: true, path: '/' + segments.join('/') });
}

/**
 * Accept the place to return to after a sign-in: a path of the same host with an optional query.
 * Null means that a browser could read it as another host, or that the path is refused.
 */
export function normalizeReturnPath(raw: string): string | null {
  if (typeof raw !== 'string' || !/^[!-~]+$/.test(raw) || /[\\#]/.test(raw)) return null;
  const at = raw.indexOf('?');
  const decision = normalizePath(at < 0 ? raw : raw.slice(0, at));
  if (!decision.ok || /^\/(?:\/|%2F)/.test(decision.path)) return null;
  return decision.path + (at < 0 ? '' : raw.slice(at));
}
