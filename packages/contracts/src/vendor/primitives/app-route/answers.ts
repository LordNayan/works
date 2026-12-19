// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { HeaderField } from './headers.js';
import { normalizeOrigin } from './origins.js';

export interface AnswerRules {
  /** `https` origins whose pages may show the app in a frame, besides its own. */
  readonly frameable?: readonly string[];
  readonly resourcePolicy?: 'same-origin' | 'cross-origin';
}

function limitsFrames([name, value]: HeaderField): boolean {
  if (/^x-frame-options$/i.test(name)) return /^[ \t]*(?:deny|sameorigin)[ \t]*$/i.test(value);
  return /^content-security-policy$/i.test(name) && /(?:^|[;,])[ \t]*frame-ancestors(?:[ \t;,]|$)/i.test(value);
}

/** The fields to add to an answer on a route that is not public. What the app set itself stays as it is. */
export function protectiveHeaders(fields: readonly HeaderField[], rules: AnswerRules = {}): HeaderField[] {
  const has = (wanted: string) => fields.some(([name]) => name.toLowerCase() === wanted);
  const added: HeaderField[] = [];
  if (!has('cross-origin-resource-policy')) {
    added.push(['Cross-Origin-Resource-Policy', rules.resourcePolicy === 'cross-origin' ? 'cross-origin' : 'same-origin']);
  }
  if (!has('x-content-type-options')) added.push(['X-Content-Type-Options', 'nosniff']);
  if (!fields.some(limitsFrames)) {
    const others = (rules.frameable ?? []).map(normalizeOrigin).filter(origin => origin?.startsWith('https://'));
    added.push(['Content-Security-Policy', ["frame-ancestors 'self'", ...others].join(' ')]);
  }
  return added;
}
