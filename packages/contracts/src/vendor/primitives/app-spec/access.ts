// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { isPublicRoutePath, routePath } from '@ever-co/app-route';
import categories from './categories.json';
import type { Report } from './settings.js';
import { entries, isThere, members, type Field, type Form, type Spec } from './spec.js';

/** Who may open an app, from the fewest people to everybody. */
export const levels = ['invited', 'members', 'signed-in', 'public'] as const;

/** The categories in which people find an app. */
export const appCategories: readonly string[] = Object.freeze(categories);

/** Something that the app may use and that a person is asked for. */
export type AppRight = 'model' | 'connection' | 'host';

export interface AccessFacts {
  /** Whether a right has a description that a person can read, so that the document needs none. */
  readonly hasDescription?: (right: AppRight, name: string) => boolean;
}

/** Whether a public route lets a request for this path through. */
function covers(route: string, path: string): boolean {
  const found = routePath(path.split(/[?#]/, 1)[0]!, 'GET', { publicRoutes: [{ path: route }] });
  return found.ok && found.kind === 'public';
}

/**
 * The paths that only the platform calls, with their places. The call of a schedule is none of them. It signs in with a
 * secret, so an app that opens all of `/api/*` for tokens can have it there.
 */
function closedPaths({ events, mail, needs, tools }: Spec): (readonly [place: string, path: string])[] {
  const found: (readonly [string, Field<string>])[] = [
    ...entries(events?.listens).map(([{ path }, at]) => [`events/listens/${at}/path`, path] as const),
    ['mail/receives/path', mail?.receives?.path],
    ...entries(needs).map(([{ consumer }, at]) => [`needs/${at}/consumer/path`, consumer?.path] as const),
    ['tools/mcp', tools?.mcp],
  ];
  return found.flatMap(([place, path]) => path ? [[place, path] as const] : []);
}

/** An environment may let in fewer people than the document, and not more. */
export function checkWidths({ access, environments }: Spec, report: Report): void {
  const level = access?.default === undefined && access !== null ? 'members' : access?.default;
  for (const [name, environment] of members(environments)) {
    const other = environment.access?.default;
    if (level && other && levels.indexOf(other) > levels.indexOf(level)) {
      report('environment_wider_access', `environments/${name}/access/default`, { limit: level });
    }
  }
}

/** Check who may open the app, and what it asks a person for. */
export function checkAccess(spec: Spec, report: Report, { hasDescription }: AccessFacts): void {
  const { access, ai, connections, needs } = spec;
  if (access?.default === 'public') report('public_access_proposed', 'access/default');
  for (const mode of ['headers', 'oidc'] as const) {
    if (access?.signIn?.mode === mode && !isThere(access.signIn[mode])) {
      report('required', 'access/signIn/' + mode, { name: mode });
    }
  }

  const closed = closedPaths(spec);
  for (const [{ path }, at] of entries(access?.publicRoutes)) {
    if (!path) continue;
    const isNarrow = isPublicRoutePath(path);
    const found = isNarrow ? closed.find(([, one]) => covers(path, one)) : undefined;
    if (!isNarrow || found) {
      report('public_route_too_wide', `access/publicRoutes/${at}/path`, found && { covers: '/spec/' + found[0] });
    }
  }

  function described(right: AppRight, name: Field<string>, purpose: Field<string>, path: string): void {
    if (purpose === null || purpose?.trim() || !name || hasDescription?.(right, name)) return;
    report('purpose_missing', path);
  }
  for (const [{ name, purpose }, at] of entries(ai?.classes)) described('model', name, purpose, `ai/classes/${at}/purpose`);
  for (const [{ provider, purpose }, at] of entries(connections)) {
    described('connection', provider, purpose, `connections/${at}/purpose`);
  }
  for (const [{ hosts }, need] of entries(needs)) {
    for (const [entry, at] of entries(hosts)) {
      const path = `needs/${need}/hosts/${at}`;
      if (typeof entry === 'string') described('host', entry, undefined, path);
      else described('host', entry.host, entry.purpose, path + '/purpose');
    }
  }
  for (const [name, at] of entries(spec.catalog?.categories)) {
    if (!appCategories.includes(name)) report('category_unknown', `catalog/categories/${at}`);
  }
}

/** Check that an app has the block of its form, and nothing that only another form can use. */
export function checkForms(spec: Spec, report: Report): void {
  const { runtime } = spec;
  function forbid(form: string, entry: object, path: string, names: readonly string[]): void {
    for (const name of names) {
      if (isThere((entry as Record<string, unknown>)[name])) report('form_forbids_field', path + name, { form });
    }
  }
  function ownBlock(entry: Form, path: string): void {
    const form = entry.form === undefined ? 'container' : entry.form;
    if (!form) return;
    if (form !== 'container' && !isThere(entry[form])) report('required', path + form, { name: form });
    forbid(form, entry, path, ['worker', 'static'].filter(name => name !== form));
  }
  if (!runtime) return;
  ownBlock(runtime, 'runtime/');
  for (const [other, at] of entries(runtime.alternatives)) ownBlock(other, `runtime/alternatives/${at}/`);

  const { form } = runtime;
  if (form === 'static') {
    // Files answer no call.
    forbid(form, spec, '', ['jobs', 'cron']);
    for (const [block, name] of [['events', 'listens'], ['mail', 'receives'], ['tools', 'mcp']] as const) {
      forbid(form, spec[block] ?? {}, block + '/', [name]);
    }
    for (const [need, at] of entries(spec.needs)) forbid(form, need, `needs/${at}/`, ['consumer']);
  }
  if (form !== 'worker') return;
  for (const [entry, at] of entries(spec.components)) forbid(form, entry, `components/${at}/`, ['volumes', 'runAsUser']);
  for (const list of ['jobs', 'cron'] as const) {
    for (const [entry, at] of entries<object>(spec[list])) forbid(form, entry, `${list}/${at}/`, ['command']);
  }
}
