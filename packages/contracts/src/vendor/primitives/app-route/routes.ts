// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { normalizePath, refused } from './path.js';

export interface PublicRoute {
  /** An exact path, or a prefix that ends in `/*`. */
  readonly path: string;
  /** Method names in upper case. GET also covers HEAD. Defaults to GET. */
  readonly methods?: readonly string[];
  /** The app checks the caller itself, so no session is looked at. */
  readonly tokenOnly?: boolean;
}

export interface PathRules {
  readonly publicRoutes?: readonly PublicRoute[];
  /** Paths that only the gateway may call, such as those of events, incoming mail and schedules. */
  readonly closedPaths?: readonly string[];
}

export type RouteDecision =
  | { readonly ok: false; readonly code: 'bad_path' }
  | {
    readonly ok: true;
    /** The one form to decide on and to forward. */
    readonly path: string;
    /** `gateway` is answered here and `closed` as if nothing were there. The others go to the app. */
    readonly kind: 'gateway' | 'closed' | 'public' | 'private';
    readonly tokenOnly: boolean;
  };

const isReserved = (path: string): boolean => (path + '/').startsWith('/.ever/');

/**
 * Check the form of a public route. The root, everything below it and the reserved paths are never public.
 * An empty segment and a path parameter are refused, because some servers drop them and so read another path.
 */
export function isPublicRoutePath(path: string): boolean {
  if (typeof path !== 'string') return false;
  const base = path.endsWith('/*') ? path.slice(0, -1) : path;
  const normal = normalizePath(base);
  return normal.ok && normal.path === base && base !== '/' && !/\*|\/\/|;|%2F|%3B/.test(base) &&
    !isReserved(lenient(base));
}

function covers(route: string, path: string): boolean {
  return route.endsWith('/*') ? path.startsWith(route.slice(0, -1)) : path === route;
}

/**
 * The most lenient reading an app could give a path: every escape decoded, empty segments and path parameters
 * dropped, letter case ignored. It only ever closes or refuses a path.
 */
function lenient(path: string): string {
  return '/' + path
    .replace(/[^\0-\x7f]+/g, text => String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/[A-Z]/g, letter => letter.toLowerCase())
    .split('/').map(segment => segment.split(';', 1)[0]).filter(Boolean).join('/');
}

function allows(route: PublicRoute, method: string): boolean {
  const methods = route.methods ?? ['GET'];
  return methods.includes(method) || (method === 'HEAD' && methods.includes('GET'));
}

/** Decide what the path of a request is before any session or policy is read. */
export function routePath(raw: string, method: string, rules: PathRules = {}): RouteDecision {
  const normal = normalizePath(raw);
  if (!normal.ok) return normal;
  const { path } = normal;
  const decide = (kind: 'gateway' | 'closed' | 'public' | 'private', tokenOnly = false): RouteDecision =>
    Object.freeze({ ok: true, path, kind, tokenOnly });
  const wide = lenient(path);
  const escapedSlash = path.includes('%2F');

  // In another spelling a server behind the gateway could take the path for one of the gateway.
  if (isReserved(wide) && (escapedSlash || !isReserved(path))) return refused;
  if (isReserved(path)) return decide('gateway');
  if (rules.closedPaths?.some(closed => lenient(closed) === wide)) return decide('closed');

  let best: PublicRoute | undefined;
  let rank = 0;
  for (const route of rules.publicRoutes ?? []) {
    if (!isPublicRoutePath(route.path) || !covers(route.path, path)) continue;
    if (escapedSlash) return refused;
    const weight = route.path.endsWith('/*') ? route.path.length : Infinity;
    if (allows(route, method) && weight > rank) [best, rank] = [route, weight];
  }
  return best ? decide('public', best.tokenOnly === true) : decide('private');
}
