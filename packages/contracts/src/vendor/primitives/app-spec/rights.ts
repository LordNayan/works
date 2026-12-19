// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { isPublicRoutePath } from '@ever-co/app-route';
import { levels } from './access.js';
import { appSpecVersionOf, checkForm, isObject } from './form.js';
import { compareText } from './issues.js';
import { resolveSpec, type AppPlace } from './resolve.js';
import texts from './rights.json';
import { entries, type Field, type List, type Spec } from './spec.js';

export type RightKind =
  | 'access' | 'admins_may_open' | 'sign_in' | 'public_route' | 'public_files' | 'token_route' | 'foreign_origin' | 'frame_origin'
  | 'cross_origin' | 'app_cors' | 'model' | 'connection' | 'app_connection' | 'ability' | 'host' | 'browser' | 'event' | 'sends_mail'
  | 'receives_mail' | 'tools' | 'tool_server';

/** Something that an app asks for and a person gives. It is plain data that can be stored as JSON. */
export interface Right {
  readonly kind: RightKind;
  /** The level, path, need, bucket, origin, class, other service, ability, host or event. */
  readonly name?: string;
  /** Methods of a route, scopes of a connection, or names of tools. Tools without it are all tools of the app. */
  readonly values?: readonly string[];
  /** What the author of the document says about it. */
  readonly purposes?: readonly string[];
}

/** Only what is `added` or `wider` needs a person. */
export type RightChange = 'added' | 'wider' | 'narrower' | 'removed' | 'same';

export interface RightLine {
  readonly change: RightChange;
  /** What the document asks for. For `removed` what was given. */
  readonly right: Right;
  /** What was given in its place, when the change is `wider` or `narrower`. */
  readonly before?: readonly Right[];
  /** The right in an English sentence. */
  readonly sentence: string;
}

interface Text {
  readonly kind: string;
  readonly sentence: string;
  /** The sentences for single names. */
  readonly names?: Readonly<Record<string, string>>;
  /** The sentence for an empty list of values. */
  readonly none?: string;
  /** The sentence without a list of values. */
  readonly all?: string;
  /** A preview that nobody vouches for does not get it. */
  readonly withheld?: boolean;
}

const table: readonly Text[] = texts;
const textOf = new Map(table.map(text => [text.kind, text]));
const placeOf = new Map(table.map(({ kind }, at) => [kind, at]));

/** A right in an English sentence. A product may have its own in other languages. */
export function describeRight({ kind, name = '', values }: Right): string {
  const text = textOf.get(kind);
  if (!text) return kind;
  const { names = {}, all, none } = text;
  const sentence = (Object.hasOwn(names, name) ? names[name] : values ? values.length === 0 && none : all) || text.sentence;
  const listed = (values ?? []).map(value => `\`${value}\``).join(', ');
  return sentence.replace(/\{(name|values)\}/g, (_, what) => what === 'name' ? name : listed);
}

/** A right without any value is nothing. Only a connection is the account then. */
const isSomething = ({ kind, values }: Right): boolean => values?.length !== 0 || textOf.get(kind)?.none !== undefined;

/** One entry for each kind and name, in one order. */
function arranged(rights: readonly Right[]): Right[] {
  const found = new Map<string, Right>();
  for (const { kind, name, values, purposes = [] } of rights) {
    const key = JSON.stringify([kind, name]);
    const known = found.get(key);
    // Without a list it is everything.
    const all = known && !known.values || !values ? undefined : [...known?.values ?? [], ...values];
    const said = [...new Set([...known?.purposes ?? [], ...purposes])];
    found.set(key, {
      kind, ...(name !== undefined && { name }), ...(all && { values: [...new Set(all)].sort(compareText) }),
      ...(said.length > 0 && { purposes: said }),
    });
  }
  return [...found.values()].filter(isSomething).sort(compareKeys);
}

const compareKeys = (a: Right, b: Right): number =>
  (placeOf.get(a.kind) ?? 0) - (placeOf.get(b.kind) ?? 0) || compareText(a.name ?? '', b.name ?? '');

/**
 * What a document asks for in one place, with the rights that every app has without asking for less. Check the document
 * first: what is wrong is left out here. The order is always the same, and each kind and name is there once.
 */
export function rightsOf(document: unknown, place: AppPlace = {}): Right[] {
  const { value } = checkForm(document);
  const checked = isObject(value) && isObject(value['spec']) ? value['spec'] : {};
  // Version 1 has no other block that asks for something.
  const isOld = appSpecVersionOf(document) === 1;
  const spec = (isOld ? { dependencies: checked['dependencies'] } : resolveSpec(checked, place).spec) as unknown as Partial<Spec>;
  const { access, ai, connections, dependencies, desktop, events, mail, needs, tools } = spec;
  const found: Right[] = [];
  function add(kind: RightKind, name?: string, values?: readonly string[], purpose?: Field<string>): void {
    found.push({ kind, ...(name !== undefined && { name }), ...(values && { values }), ...(purpose?.trim() && { purposes: [purpose] }) });
  }
  const textsOf = (list: List<string>) => entries(list).map(([text]) => text);

  add('access', access?.default ?? 'members');
  if (access?.adminsMayOpen !== false) add('admins_may_open');
  const mode = access?.signIn?.mode;
  if (mode && mode !== 'identity') add('sign_in', mode);
  for (const [{ path, methods, tokenOnly }] of entries(access?.publicRoutes)) {
    const all = methods ? textsOf(methods) : ['GET'];
    // Any other path matches nothing.
    if (path && isPublicRoutePath(path)) add(tokenOnly ? 'token_route' : 'public_route', path, all.includes('GET') ? [...all, 'HEAD'] : all);
  }
  for (const origin of textsOf(access?.foreignOrigins)) add('foreign_origin', origin);
  for (const origin of textsOf(access?.frameable)) add('frame_origin', origin);
  if (access?.resourcePolicy === 'cross-origin') add('cross_origin');
  if (access?.cors === 'app') add('app_cors');
  for (const [{ name, purpose }] of entries(ai?.classes)) if (name) add('model', name, undefined, purpose);
  for (const [{ provider, as, scopes, purpose }] of entries(connections)) {
    if (provider) add(as === 'app' ? 'app_connection' : 'connection', provider, textsOf(scopes), purpose);
  }
  for (const ability of textsOf(desktop?.abilities)) add('ability', ability);
  for (const bucket of textsOf(dependencies?.objectStorage?.publicBuckets)) add('public_files', bucket);
  for (const [{ name, type, public: isPublic, hosts, purpose }] of entries(needs)) {
    if (type === 'files' && isPublic && name) add('public_files', name, undefined, purpose);
    if (type === 'browser') add('browser', undefined, undefined, purpose);
    for (const [entry] of entries(hosts)) {
      const { host, purpose: own } = typeof entry === 'string' ? { host: entry, purpose: undefined } : entry;
      if (host) add('host', host, undefined, own?.trim() ? own : purpose);
    }
  }
  for (const [{ name }] of entries(events?.listens)) if (name) add('event', name);
  if (mail?.sends || dependencies?.smtp) add('sends_mail');
  if (mail?.receives) add('receives_mail');
  const include = tools?.include === undefined ? undefined : textsOf(tools.include);
  if (tools?.openapi && include?.length !== 0) add('tools', undefined, include);
  if (tools?.mcp) add('tool_server');
  return arranged(found);
}

const isRoute = ({ kind }: Right): boolean => kind === 'public_route' || kind === 'token_route';
const widthOf = ({ name }: Right): number => (levels as readonly (string | undefined)[]).indexOf(name);

/** Whether a right reaches as far as another one, apart from the values. */
function reaches(right: Right, other: Right): boolean {
  if (right.kind !== other.kind) return false;
  if (right.kind === 'access') return widthOf(right) >= widthOf(other);
  const { name = '' } = right;
  return isRoute(right) && name.endsWith('/*') ? other.name?.startsWith(name.slice(0, -1)) === true : right.name === other.name;
}

/** What two rights both give. The reasons are those of the first one. */
function common(right: Right, other: Right): Right | undefined {
  const narrow = [right, other].find(one => reaches(right, one) && reaches(other, one));
  if (!narrow) return undefined;
  const { kind, name } = narrow;
  const values = right.values && other.values ? right.values.filter(value => other.values?.includes(value)) : right.values ?? other.values;
  const both = { kind, ...(name !== undefined && { name }), ...(values && { values }), ...(right.purposes && { purposes: right.purposes }) };
  return isSomething(both) ? both : undefined;
}

function isCovered(right: Right, rights: readonly Right[]): boolean {
  const around = rights.filter(one => reaches(one, right));
  if (!right.values) return around.some(({ values }) => !values);
  return around.length > 0 && right.values.every(value => around.some(({ values }) => !values || values.includes(value)));
}

const isSame = (a: Right, b: Right, parts = ({ kind, name, values }: Right): unknown => [kind, name, values]): boolean =>
  JSON.stringify(parts(a)) === JSON.stringify(parts(b));

const isAccess = ({ kind }: Right): boolean => kind === 'access';

/** What counts before a new document. Nobody decided yet who may open an app: then it is there for the members. */
function oldRights(given: readonly Right[] = [{ kind: 'admins_may_open' }]): Right[] {
  return arranged(given.some(isAccess) ? given : [{ kind: 'access', name: 'members' }, ...given]);
}

/**
 * Compare what a document asks for with what was given. Leave out `given` for a new app: it has only what an empty
 * document asks for. A yes to a line counts for its right with these values and reasons, see `keepRights`.
 */
export function compareRights(given: readonly Right[] | undefined, wanted: readonly Right[]): RightLine[] {
  const [old, next] = [oldRights(given), arranged(wanted)];
  const replaced = new Set<Right>();
  const lines = next.map((right): Omit<RightLine, 'sentence'> => {
    if (old.some(one => isSame(one, right))) return { change: 'same', right };
    const before = old.filter(one => common(right, one));
    if (before.length === 0) return { change: 'added', right };
    for (const one of before) replaced.add(one);
    return { change: isCovered(right, old) ? 'narrower' : 'wider', right, before };
  });
  const removed = old.filter(one => !replaced.has(one) && !isCovered(one, next)).map(right => ({ change: 'removed' as const, right }));
  return [...lines, ...removed].sort((a, b) => compareKeys(a.right, b.right)).map(line => ({ ...line, sentence: describeRight(line.right) }));
}

/**
 * What counts now. A right that became narrower or is gone does so at once. Of one that is new or wider only what was
 * given already, until `accepted` has exactly the right of its line. Who may open the app stays as it was decided, also
 * if the document asks for fewer people now.
 */
export function keepRights(given: readonly Right[] | undefined, wanted: readonly Right[], accepted: readonly Right[] = []): Right[] {
  const next = arranged(wanted);
  const agreed = next.filter(right => accepted.some(one => isSame(one, right, ({ kind, name, values, purposes }) => [kind, name, values, purposes])));
  const old = arranged([...oldRights(given), ...agreed]);
  const decided = agreed.find(isAccess) ?? given?.find(isAccess);
  const kept = next.flatMap(right => {
    if (isAccess(right) && decided) return [decided];
    return isCovered(right, old) ? [right] : old.flatMap(one => common(right, one) ?? []);
  });
  return arranged(kept);
}

/**
 * The rights that a preview may have whose source nobody vouches for: no connections, and nothing that the app does in
 * its own name.
 */
export const previewRights = (rights: readonly Right[]): Right[] => arranged(rights).filter(({ kind }) => !textOf.get(kind)?.withheld);

/**
 * A digest of rights, to bind a yes to exactly what a person saw. Take the rights of the lines that need a person. The
 * order does not matter.
 */
export async function hashRights(rights: readonly Right[]): Promise<string> {
  const list = arranged(rights).map(({ kind, name = null, values = null, purposes = [] }) => [kind, name, values, purposes]);
  const bytes = new TextEncoder().encode(JSON.stringify(list));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return 'sha256:' + Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}
