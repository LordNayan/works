// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

/** The programs in front of the gateway whose forwarding header is believed. */
export interface TrustedEntry {
  /** Addresses, or ranges such as `10.0.0.0/8`. A range in a wrong form is ignored. */
  readonly ranges?: readonly string[];
  /** Believe a peer without an address, on a local socket that only the entry can open. */
  readonly localSocket?: boolean;
}

interface Range { readonly groups: readonly number[]; readonly bits: number }

function words(text: string): number[] | null {
  if (!text) return [];
  const groups = text.split(':');
  return groups.every(group => /^[0-9A-Fa-f]{1,4}$/.test(group)) ? groups.map(group => Number.parseInt(group, 16)) : null;
}

/** Eight groups. An IPv4 address is held in its mapped form. */
function parse(input: string): number[] | null {
  let text = input;
  const dotted = /^(.*:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (dotted) {
    const octets = dotted.slice(2).map(Number);
    if (octets.some((octet, index) => octet > 255 || String(octet) !== dotted[index + 2])) return null;
    const [a, b, c, d] = octets as [number, number, number, number];
    text = (dotted[1] ?? '::ffff:') + (a * 256 + b).toString(16) + ':' + (c * 256 + d).toString(16);
  }
  const halves = text.split('::');
  const left = words(halves[0]!);
  const right = words(halves[1] ?? '');
  if (!left || !right || halves.length > 2 || !text) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 1) return missing === 0 ? left : null;
  return missing > 0 ? [...left, ...new Array<number>(missing).fill(0), ...right] : null;
}

function isV4(groups: readonly number[]): boolean {
  return groups[5] === 0xffff && groups.slice(0, 5).every(group => group === 0);
}

function print(groups: readonly number[]): string {
  if (isV4(groups)) return groups.slice(6).flatMap(group => [group >> 8, group & 255]).join('.');
  let start = 0;
  let length = 1;
  for (let from = 0; from < 8; from++) {
    let to = from;
    while (groups[to] === 0) to++;
    if (to - from > length) [start, length] = [from, to - from];
  }
  const text = (part: readonly number[]) => part.map(group => group.toString(16)).join(':');
  return length === 1 ? text(groups) : text(groups.slice(0, start)) + '::' + text(groups.slice(start + length));
}

function parseRange(text: string): Range | null {
  const parts = /^([^/]+)(?:\/([1-9]\d{0,2}))?$/.exec(text);
  const groups = parts && parse(parts[1]!);
  if (!groups) return null;
  const written = parts[1]!.includes(':') ? 0 : 96;
  const bits = parts[2] === undefined ? 128 : written + Number(parts[2]);
  // The whole of IPv4 in its mapped form names everybody as well.
  return bits > 128 || (isV4(groups) && bits <= 96) ? null : { groups, bits };
}

function contains({ groups, bits }: Range, address: readonly number[]): boolean {
  return isV4(groups) === isV4(address) && groups.every((group, index) => {
    const shift = Math.min(16, Math.max(0, (index + 1) * 16 - bits));
    return group >> shift === address[index]! >> shift;
  });
}

/** Check one entry of `TrustedEntry.ranges` at configuration time. A range that covers everybody is refused. */
export function isAddressRange(text: string): boolean {
  return typeof text === 'string' && parseRange(text) !== null;
}

/**
 * Name the one address a request came from: the peer, or the last address that a trusted entry added to
 * `X-Forwarded-For`. A header from any other peer is never believed. Null means that no address is known.
 */
export function callerAddress(
  peer: string | null, forwardedFor: readonly string[], entry: TrustedEntry = {},
): string | null {
  const direct = peer === null ? null : parse(peer.split('%', 1)[0]!);
  const trusted = direct === null
    ? peer === null && entry.localSocket === true
    : entry.ranges?.map(parseRange).some(range => range !== null && contains(range, direct));
  if (trusted) {
    const last = (forwardedFor.at(-1) ?? '').split(',').at(-1)!.replace(/^[ \t]+|[ \t]+$/g, '');
    const address = /^\[([^\]]*:[^\]]*)\](?::\d{1,5})?$/.exec(last) ?? /^([\d.]+):\d{1,5}$/.exec(last);
    const groups = parse(address ? address[1]! : last);
    if (groups) return print(groups);
  }
  return direct && print(direct);
}
