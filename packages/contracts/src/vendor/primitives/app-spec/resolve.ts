// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { levels } from './access.js';
import { appSpecVersionOf, isObject, isSecretSetting, step } from './form.js';
import type { AppIssue } from './issues.js';

/** Where an app runs. A place that the document says nothing about changes nothing. */
export interface AppPlace {
  /** Kind of the target, such as `node`. */
  readonly target?: string;
  /** Name of the environment, such as `staging`. */
  readonly environment?: string;
}

/** Places in a resolved document that come from another place of the original, as JSON Pointers. */
export type AppOrigins = Readonly<Record<string, string>>;

export interface ResolvedDocument {
  /** The document with all changes in it, and without the blocks `targets` and `environments`. */
  readonly document: unknown;
  readonly origins: AppOrigins;
}

type Block = Record<string, unknown>;

/** The changes for one target or environment. A name that starts with `x-` is a note. */
function changesOf(blocks: unknown, name: string | undefined): Block {
  if (name === undefined || name.startsWith('x-') || !isObject(blocks) || !Object.hasOwn(blocks, name)) return {};
  const found = blocks[name];
  return isObject(found) ? found : {};
}

function nameOf(entry: unknown): string | undefined {
  return isObject(entry) && typeof entry['name'] === 'string' ? entry['name'] : undefined;
}

/** The position of the first entry with each name. */
function positionsOf(list: readonly unknown[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const [at, entry] of list.entries()) {
    const name = nameOf(entry);
    if (name !== undefined && !found.has(name)) found.set(name, at);
  }
  return found;
}

/** Why a setting of the document is a secret, with the place of the field that says so. */
interface Secret {
  readonly value: unknown;
  readonly from: string;
}

/** The settings that are secrets. If a name stands twice, one of them is enough. */
function secretsOf(settings: unknown, place: string): Map<string, Secret> {
  const found = new Map<string, Secret>();
  for (const [at, entry] of Array.isArray(settings) ? settings.entries() : []) {
    const name = nameOf(entry);
    if (name === undefined || found.has(name) || !isSecretSetting(entry)) continue;
    const { secret } = entry as Block;
    const isMarked = secret !== undefined && secret !== false;
    found.set(name, { value: isMarked ? secret : true, from: `${place}/${at}/${isMarked ? 'secret' : 'generate'}` });
  }
  return found;
}

/** The named fields of a change. Everything else has no effect. */
function pick(changes: unknown, names: readonly string[]): Block {
  return isObject(changes) ? Object.fromEntries(Object.entries(changes).filter(([name]) => names.includes(name))) : {};
}

/** Lists in which an entry of a change replaces the one with its name, or comes at the end. */
const listsWithNames: readonly string[] = ['env', 'args', 'services'];

/** Put the changes for a place into the block `spec`. */
export function resolveSpec(
  { targets, environments, ...source }: Block, { target, environment }: AppPlace,
): { readonly spec: Block; readonly origins: AppOrigins } {
  const origins: Record<string, string> = {};
  let spec = source;

  /** The block with the changes in it. It keeps what they do not name. */
  function merged(own: Block, place: string, changes: Block, from: string): Block {
    const found = new Map(Object.entries(own));
    for (const [name, change] of Object.entries(changes)) {
      if (name.startsWith('x-')) continue;
      const [old, to, other] = [found.get(name), place + step(name), from + step(name)];
      if (listsWithNames.includes(name)) {
        found.set(name, withEntries(found.has(name) ? old : [], to, change, other, secretsOf(name === 'env' ? old : [], to)));
      } else if (!isObject(old) || name === 'runtime') {
        // A form takes only its own block, so nothing of the other form may be left.
        found.set(name, change);
        origins[to] = other;
      } else if (isObject(change)) found.set(name, merged(old, to, change, other));
    }
    return Object.fromEntries(found);
  }

  function withEntries(
    own: unknown, place: string, changes: unknown, from: string, secrets: ReadonlyMap<string, Secret>,
  ): unknown {
    if (!Array.isArray(own)) return own;
    const result: unknown[] = [...own];
    if (!Array.isArray(changes)) {
      // One unknown entry stands for all that may be meant.
      origins[`${place}/${result.length}`] = from;
      return [...result, null];
    }
    const [positions, first] = [positionsOf(own), positionsOf(changes)];
    for (const [other, entry] of changes.entries()) {
      const name = nameOf(entry);
      if (name !== undefined && first.get(name) !== other) continue;
      const at = (name === undefined ? undefined : positions.get(name)) ?? result.length;
      result[at] = entry;
      origins[`${place}/${at}`] = `${from}/${other}`;
      // A forgotten word in an environment must not show the value.
      const hidden = name === undefined ? undefined : secrets.get(name);
      if (hidden && (entry as Block)['secret'] !== true) {
        result[at] = { ...entry as Block, secret: hidden.value };
        origins[`${place}/${at}/secret`] = hidden.from;
      }
    }
    return result;
  }

  /** Change the named fields in entries that the document has. */
  function changeEntries(list: string, changes: Block, from: string, names: readonly string[]): void {
    const [own, others] = [spec[list], changes[list]];
    if (!Array.isArray(own) || !Array.isArray(others)) return;
    const result: unknown[] = [...own];
    const positions = positionsOf(own);
    for (const [name, other] of positionsOf(others)) {
      const at = positions.get(name);
      if (at === undefined) continue;
      result[at] = merged(own[at] as Block, `/spec/${list}/${at}`, pick(others[other], names), `${from}/${list}/${other}`);
    }
    spec = { ...spec, [list]: result };
  }

  /** Only fewer people. What lets in more people is a mistake, and it stays without effect. */
  function changeAccess(changes: Block, from: string): void {
    const access = Object.hasOwn(spec, 'access') ? spec['access'] : {};
    const change = pick(changes['access'], ['default']);
    if (!isObject(access)) return;
    const widthOf = (level: unknown) => (levels as readonly unknown[]).indexOf(level);
    const [own, wanted] = [widthOf(Object.hasOwn(access, 'default') ? access['default'] : 'members'), widthOf(change['default'])];
    if (wanted >= 0 && wanted <= own) spec = { ...spec, access: merged(access, '/spec/access', change, from + '/access') };
  }

  if (target !== undefined) {
    const [changes, from] = [changesOf(targets, target), '/spec/targets' + step(target)];
    spec = merged(spec, '/spec', pick(changes, ['runtime', 'build']), from);
    changeEntries('needs', changes, from, ['engines']);
    changeEntries('components', changes, from, ['resources', 'replicas']);
  }
  if (environment !== undefined) {
    const [changes, from] = [changesOf(environments, environment), '/spec/environments' + step(environment)];
    spec = merged(spec, '/spec', pick(changes, ['env']), from);
    changeAccess(changes, from);
    changeEntries('components', changes, from, ['resources']);
    changeEntries('cron', changes, from, ['enabled']);
  }
  return { spec, origins };
}

/**
 * The document as it is for one place: first with the changes for the target, then with those for the environment, which
 * have the last word. A block keeps the fields that a change does not name. In `env`, `build.args` and `build.services`
 * an entry replaces the one with its name, or comes at the end. Only `runtime` is replaced as a whole. A setting that is
 * a secret in the document stays one.
 *
 * Check the document first, this function does not look for mistakes. Nothing is changed in the given document.
 *
 * A document of version 1 has no changes and comes back as it is.
 */
export function resolveDocument(document: unknown, place: AppPlace): ResolvedDocument {
  if (!isObject(document) || !isObject(document['spec']) || appSpecVersionOf(document) === 1) return { document, origins: {} };
  const { spec, origins } = resolveSpec(document['spec'], place);
  return { document: { ...document, spec }, origins };
}

/** The place in the original document for a place in the resolved one. */
export function originOf(origins: AppOrigins, path: string): string {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    const from = origins[path.slice(0, end)];
    if (from !== undefined) return from + path.slice(end);
  }
  return path;
}

/** The same issue with the places of the original document. */
export function issueAtOrigin(issue: AppIssue, origins: AppOrigins): AppIssue {
  const place = (path: string) => originOf(origins, path);
  const { other, covers, entries } = issue.params as Readonly<Record<string, string | undefined>>;
  return {
    ...issue,
    path: place(issue.path),
    params: {
      ...issue.params,
      ...(other !== undefined && { other: place(other) }),
      ...(covers !== undefined && { covers: place(covers) }),
      ...(entries !== undefined && { entries: entries.split(', ').map(place).join(', ') }),
    },
    ...(issue.fix && { fix: { ...issue.fix, path: place(issue.fix.path) } }),
  };
}
