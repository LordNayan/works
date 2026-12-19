// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { trim } from './cookies.js';
import type { HeaderField } from './headers.js';
import { normalizeHost } from './host.js';

export interface OriginRules {
  /** The web origin of the app, such as `https://notes.example.com`. */
  readonly self: string;
  /**
   * Look up another app of the same gateway by its host. True and false tell whether it has a grant to this
   * app. Undefined means that the host is no app.
   */
  readonly peer?: (host: string) => boolean | undefined;
  /**
   * Whether any other app has a grant to this app. Every answer then says that it depends on the origin. Unless you
   * say false, this is so as soon as there is a `peer`.
   */
  readonly granted?: boolean | undefined;
  /** `https` origins of other sites whose pages may call the app. */
  readonly listed?: readonly string[];
}

export interface OriginRequest {
  readonly method: string;
  /** The request asks for a WebSocket or another upgrade. */
  readonly upgrade?: boolean;
  /** The values as received. Null when the field is absent. */
  readonly origin: string | null;
  readonly fetchSite: string | null;
  /** The gateway acts on a bearer token and not on a cookie. */
  readonly bearer: boolean;
}

export type OriginRefusal = 'origin_refused' | 'cross_app_denied';
export type OriginDecision = { readonly ok: true } | { readonly ok: false; readonly code: OriginRefusal };

export interface PreflightRequest {
  readonly method: string;
  readonly origin: string | null;
  /** `Access-Control-Request-Method` and `Access-Control-Request-Headers`. Null when absent. */
  readonly requestMethod: string | null;
  readonly requestHeaders: string | null;
}

export type PreflightDecision =
  /** This is an ordinary request. */
  | { readonly kind: 'none' }
  /** The app answers preflights itself. Forward this one without a person. */
  | { readonly kind: 'forward' }
  | { readonly kind: 'allow'; readonly status: 204; readonly headers: readonly HeaderField[] }
  | { readonly kind: 'refuse'; readonly status: 403; readonly code: OriginRefusal };

const allowed: OriginDecision = Object.freeze({ ok: true });
const token = /^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/;
const isRead = (method: string) => method === 'GET' || method === 'HEAD' || method === 'OPTIONS';

function refuse(code: OriginRefusal): OriginDecision {
  return Object.freeze({ ok: false, code });
}

/**
 * Write a web origin in the form used for comparison: lower case, without the standard port of its scheme.
 * Null stands for anything else, also for the opaque origin `null`.
 */
export function normalizeOrigin(raw: string): string | null {
  const parts = typeof raw === 'string' ? /^(https?):\/\/([^:]+)(?::(\d+))?$/i.exec(raw) : null;
  const host = parts && normalizeHost(parts[2]! + (parts[3] === undefined ? '' : ':' + parts[3]));
  if (!host) return null;
  const scheme = parts[1]!.toLowerCase();
  const port = parts[3] ?? '';
  return scheme + '://' + host + (port === '' || port === (scheme === 'https' ? '443' : '80') ? '' : ':' + port);
}

function decide(raw: string, rules: OriginRules): OriginDecision {
  const origin = normalizeOrigin(raw);
  const self = normalizeOrigin(rules.self);
  if (!origin || !self) return refuse('origin_refused');
  if (origin === self) return allowed;
  const [, scheme, host, port] = /^(https?):\/\/([^:]+)(.*)$/.exec(origin)!;
  // Apps of one gateway share its scheme and port. Another port is another program.
  if (self.startsWith(scheme + '://') && self.replace(/^[a-z]+:\/\/[^:]+/, '') === port) {
    const grant = rules.peer?.(host!);
    if (grant !== undefined) return grant === true ? allowed : refuse('cross_app_denied');
  }
  const listed = scheme === 'https' && rules.listed?.some(entry => normalizeOrigin(entry) === origin);
  return listed ? allowed : refuse('origin_refused');
}

/**
 * Decide whether a page may send this request to the app. Apply it to every request before a session is used.
 * Being on the same site is never a reason to pass.
 */
export function checkOrigin(request: OriginRequest, rules: OriginRules): OriginDecision {
  if (isRead(request.method) && request.upgrade !== true) return allowed;
  if (request.origin !== null) return decide(request.origin, rules);
  const passes = request.fetchSite === null ? request.bearer === true
    : request.fetchSite === 'same-origin' || request.fetchSite === 'none';
  return passes ? allowed : refuse('origin_refused');
}

/**
 * Check a request to a page of the gateway itself. A change is accepted only from a page of the same origin that
 * sent the form token of the session.
 */
export function checkOwnPage(
  method: string, origin: string | null, self: string, validFormToken: boolean,
): OriginDecision {
  if (isRead(method)) return allowed;
  const same = origin !== null && normalizeOrigin(origin) !== null && normalizeOrigin(origin) === normalizeOrigin(self);
  return same && validFormToken === true ? allowed : refuse('origin_refused');
}

/** Whether another origin may read the answers of the app. A cache must then keep them apart by origin. */
const hasReaders = ({ granted, peer, listed }: OriginRules) => (granted ?? peer !== undefined) || !!listed?.length;

/**
 * The fields that let an allowed origin read an answer of the gateway itself. For any other origin, and without one,
 * only `Vary`, and only if other origins may read the answers of the app.
 */
export function readableBy(origin: string | null, rules: OriginRules): HeaderField[] {
  if (origin === null || !decide(origin, rules).ok) return hasReaders(rules) ? [['Vary', 'Origin']] : [];
  return [
    ['Access-Control-Allow-Origin', origin],
    ['Access-Control-Allow-Credentials', 'true'],
    ['Vary', 'Origin'],
  ];
}

/**
 * Give the fields of an answer of the app after the decision who may read it. Apply it to every answer, whatever
 * the method was and also without an origin. An app may say `*`, but only the gateway names an origin or lets the
 * session be used. When the app answers such questions itself, its fields stay as they are.
 */
export function readableAnswer(
  fields: readonly HeaderField[], origin: string | null, rules: OriginRules, answeredBy: 'gateway' | 'app' = 'gateway',
): HeaderField[] {
  if (answeredBy === 'app') return [...fields];
  const own = fields.filter(([name]) => /^access-control-allow-origin$/i.test(name));
  const rest = fields.filter(([name]) => !/^access-control-allow-(?:origin|credentials)$/i.test(name));
  const added = readableBy(origin, rules);
  const readers = added.filter(([name]) => name !== 'Vary');
  if (!readers.length && own.length === 1 && trim(own[0]![1]) === '*') readers.push(['Access-Control-Allow-Origin', '*']);
  if (!added.length) return [...rest, ...readers];
  const varies = ([name]: HeaderField) => /^vary$/i.test(name);
  const names = rest.filter(varies).flatMap(([, value]) => value.split(',').map(trim));
  const at = rest.findIndex(varies);
  if (at < 0) rest.push(['Vary', 'Origin']);
  else if (!names.some(name => /^(?:\*|origin)$/i.test(name))) {
    const [name, value] = rest[at]!;
    rest[at] = [name, trim(value) ? value + ', Origin' : 'Origin'];
  }
  return [...rest, ...readers];
}

/** Answer the question a browser asks before a request to another origin. It needs no session. */
export function answerPreflight(
  request: PreflightRequest, rules: OriginRules, answeredBy: 'gateway' | 'app' = 'gateway',
): PreflightDecision {
  const { method, origin, requestMethod, requestHeaders } = request;
  if (method !== 'OPTIONS' || requestMethod === null) return Object.freeze({ kind: 'none' });
  if (answeredBy === 'app') return Object.freeze({ kind: 'forward' });
  const names = (requestHeaders ?? '').split(',').map(trim).filter(Boolean);
  const decision = origin === null ? refuse('origin_refused') : decide(origin, rules);
  const wellFormed = token.test(requestMethod) && names.every(name => token.test(name));
  if (!decision.ok || !wellFormed) {
    return Object.freeze({ kind: 'refuse', status: 403, code: decision.ok ? 'origin_refused' : decision.code });
  }
  const headers: HeaderField[] = [
    ['Access-Control-Allow-Origin', origin!],
    ['Access-Control-Allow-Credentials', 'true'],
    ['Access-Control-Allow-Methods', requestMethod],
  ];
  if (names.length) headers.push(['Access-Control-Allow-Headers', names.join(', ')]);
  headers.push(['Vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers']);
  return Object.freeze({ kind: 'allow', status: 204, headers: Object.freeze(headers) });
}
