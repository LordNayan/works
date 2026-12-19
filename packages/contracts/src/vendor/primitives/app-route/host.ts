// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const form = /^([A-Za-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/;
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Reduce a host to the form used for an exact lookup: lower case, without port and without one trailing dot.
 * Null means that the value can name no app. A bracketed address is never the host of an app.
 */
export function normalizeHost(raw: string): string | null {
  const parts = typeof raw === 'string' ? form.exec(raw) : null;
  if (!parts || Number(parts[2] ?? 1) > 65535) return null;
  const host = parts[1]!.toLowerCase().replace(/\.$/, '');
  return host.length <= 253 && host.split('.').every(part => label.test(part)) ? host : null;
}
