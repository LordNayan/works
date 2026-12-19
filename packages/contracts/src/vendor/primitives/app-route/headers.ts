// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export type HeaderField = readonly [name: string, value: string];

export interface HeaderRules {
  /**
   * More names that never come from outside: those the app trusts from its gateway, and those that steer
   * the hosting platform.
   */
  readonly refusedNames?: readonly string[];
  /** The gateway accepted the upgrade of this request, so `Upgrade` is forwarded. */
  readonly upgrade?: boolean;
  /** The route is public, so a field that names another method than the one decided on is removed. */
  readonly publicRoute?: boolean;
}

export interface Authorization {
  readonly owner: 'gateway' | 'app';
  /** The token to verify. Null for a value of the app, and for a gateway token in a form that is never accepted. */
  readonly token: string | null;
}

// Signed values between apps. A receiver checks them itself.
const passed = new Set([
  'x-ever-client-ip', 'x-ever-timestamp', 'x-ever-signature', 'x-ever-signature-256', 'x-ever-delivery',
  'x-ever-token', 'x-ever-email-signature',
]);
const alwaysRemoved = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'transfer-encoding',
  'forwarded', 'x-real-ip', 'x-original-url', 'x-rewrite-url',
  // Many apps read the address of the caller from these, and a caller can send them freely.
  'cf-connecting-ip', 'true-client-ip', 'x-client-ip', 'x-cluster-client-ip', 'fastly-client-ip',
  // Some programs take their own outgoing proxy from this one.
  'proxy',
]);
const otherMethod = new Set(['x-http-method-override', 'x-http-method', 'x-method-override']);
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Some servers give an app `X-Name` and `X_Name` under one key, so both are compared as one. */
function comparable(name: string): string {
  return name.replace(/[A-Z]/g, letter => letter.toLowerCase()).replaceAll('_', '-');
}

function decodeBase64(text: string): string {
  let output = '';
  let bits = 0;
  let count = 0;
  for (const character of text) {
    bits = ((bits << 6) | alphabet.indexOf(character)) & 0xffff;
    count += 6;
    if (count >= 8) {
      count -= 8;
      output += String.fromCharCode((bits >> count) & 0xff);
    }
  }
  return output;
}

/** Tell a token of this gateway from a value of the app. A gateway token is never forwarded, in any form. */
export function readAuthorization(value: string): Authorization {
  const token = /^bearer +(\S+)$/i.exec(value)?.[1];
  if (token !== undefined && /^evg_[A-Za-z0-9._~+/-]+=*$/.test(token)) return Object.freeze({ owner: 'gateway', token });
  const basic = /^basic +([A-Za-z0-9+/]*)/i.exec(value)?.[1] ?? '';
  const holds = [value, decodeBase64(basic)].some(text => /(?:^|[^A-Za-z0-9._~+/-])evg_/.test(text));
  return Object.freeze({ owner: holds ? 'gateway' : 'app', token: null });
}

/**
 * Keep the fields of an outside request that the app may see, in their order. Cookies are handled separately.
 * Add the fields of the gateway afterwards.
 */
export function filterRequestHeaders<Field extends HeaderField>(
  fields: readonly Field[], rules: HeaderRules = {},
): Field[] {
  const refused = new Set(rules.refusedNames?.map(comparable));
  for (const [name, value] of fields) {
    if (comparable(name) !== 'connection') continue;
    for (const option of value.split(',')) refused.add(comparable(option.replace(/^[ \t]+|[ \t]+$/g, '')));
  }
  return fields.filter(([raw, value]) => {
    if (!/^[A-Za-z0-9-]+$/.test(raw)) return false;
    const name = comparable(raw);
    if (name === 'upgrade') return rules.upgrade === true;
    if (refused.has(name) || alwaysRemoved.has(name) || name.startsWith('x-forwarded-')) return false;
    if (rules.publicRoute && otherMethod.has(name)) return false;
    if (name.startsWith('x-ever-') && !passed.has(name) && !name.startsWith('x-ever-works-')) return false;
    return name !== 'authorization' || readAuthorization(value).owner === 'app';
  });
}
