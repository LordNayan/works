// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export type CookieDecision =
  | { readonly ok: false; readonly code: 'bad_cookie' }
  | {
    readonly ok: true;
    /** The session of this app, the session of the home and the running sign-in. Null when absent. */
    readonly app: string | null;
    readonly home: string | null;
    readonly state: string | null;
    /** The cookies of the app, as one header value. Null when there are none. */
    readonly forward: string | null;
  };

/** Plain HTTP on one computer has no `__Host-` cookies, so a local gateway uses names of its own. */
export type CookieProfile = 'web' | 'local';

const single = /^(?:__Host-ever_(?:app|home|state)|ever_(?:app|home|state)_local)$/;
const reserved = /^(?:__(?:host|secure)-ever_|ever_(?:app|home|state)_local[ \t]*(?:=|$))/i;

export function trim(text: string): string {
  return text.replace(/^[ \t]+|[ \t]+$/g, '');
}

/** Separate the cookies of the gateway from those of the app. A doubled gateway cookie is refused. */
export function splitCookies(headers: readonly string[], profile: CookieProfile = 'web'): CookieDecision {
  const own = new Map<string, string>();
  const kept: string[] = [];
  for (const pair of headers.flatMap(header => header.split(';')).map(trim).filter(Boolean)) {
    const at = pair.indexOf('=');
    const name = trim(at < 0 ? pair : pair.slice(0, at));
    if (single.test(name)) {
      if (own.has(name)) return Object.freeze({ ok: false, code: 'bad_cookie' });
      own.set(name, at < 0 ? '' : trim(pair.slice(at + 1)));
    }
    if (!reserved.test(name)) kept.push(pair);
  }
  const read = (part: string) => own.get(profile === 'local' ? `ever_${part}_local` : `__Host-ever_${part}`) ?? null;
  return Object.freeze({
    ok: true, app: read('app'), home: read('home'), state: read('state'), forward: kept.join('; ') || null,
  });
}

/**
 * Check one `Set-Cookie` value of an app. Null means that it must be dropped, because the name belongs to the
 * gateway. A `Domain` attribute is removed, so that the cookie stays on the host of the app.
 */
export function filterSetCookie(value: string): string | null {
  const [pair = '', ...attributes] = value.split(';');
  // Browsers send a cookie without a name as its bare value, which would then read as a name.
  if (reserved.test(pair.replace(/^[ \t=]+/, ''))) return null;
  return [pair, ...attributes.filter(attribute => !/^[ \t]*domain[ \t]*(?:=|$)/i.test(attribute))].join(';');
}
