// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { Report } from './settings.js';
import { entries, members, type Field, type List, type Need, type Spec } from './spec.js';

/** Values that every app gets from the platform. A new one is a breaking change for documents that have the name. */
const platform: ReadonlySet<string> = new Set([
  'EVER', 'EVER_APP_ID', 'EVER_APP_TOKEN', 'EVER_APP_URL', 'EVER_ENVIRONMENT', 'EVER_GATEWAY_URL', 'EVER_KEYS_URL',
  'EVER_SERVICES_URL',
]);
const platformPrefix = 'EVER_WORKS_';
/** Every app has these two, so the document cannot say what they mean. */
const builtInRoles: readonly string[] = ['admin', 'user'];

/** What an app gets for a need in any of its forms: the name itself, or the name with an ending. */
const endings: Readonly<Record<string, readonly string[]>> = {
  app: ['_URL'],
  browser: [''],
  cache: ['_URL'],
  files: ['', '_ENDPOINT', '_BUCKET', '_KEY', '_SECRET'],
  images: [''],
  keyValue: ['', '_URL'],
  metrics: [''],
  outbound: [],
  queue: [''],
  sql: ['', '_URL'],
  state: [''],
  steps: [''],
  vectors: ['', '_URL', '_KEY'],
};

/** The needs that the short form `dependencies` stands for. */
const short: readonly (readonly [name: 'postgres' | 'redis' | 'objectStorage', is: (need: Need) => boolean])[] = [
  ['postgres', ({ type, engines }) => type === 'sql' && !!engines?.some(engine => engine === 'postgres' || engine === 'any')],
  ['redis', ({ type }) => type === 'cache'],
  ['objectStorage', ({ type }) => type === 'files'],
];

/** The name of a need or a component as a variable. */
const asVariable = (name: string): string => name.toUpperCase().replaceAll('-', '_');

/**
 * Check that every name stands for one thing. `spec` may have the changes for one place in it, `source` is what the
 * author has written.
 */
export function checkNames(spec: Spec, source: Spec, version: number, report: Report): void {
  const isOld = version === 1;

  /** The names of one list. `taken` has names that other entries take without writing them. */
  function unique(list: string, given: List<object>, taken: ReadonlyMap<string, string> = new Map(), key = 'name'): void {
    const first = new Map<string, string>();
    for (const [entry, at] of entries(given)) {
      const name = (entry as Readonly<Record<string, Field<string>>>)[key];
      if (!name) continue;
      const other = taken.get(name) ?? first.get(name);
      const path = `${list}/${at}/${key}`;
      if (other !== undefined) report('duplicate_name', path, { other });
      if (!first.has(name)) first.set(name, '/spec/' + path);
    }
  }

  // A document of version 1 stays valid. There the value of the platform wins.
  const clash = (path: string, other: string, ending = ''): void =>
    report('reserved_name', path, { other, ...(ending && { ending }) }, isOld ? { level: 'warning' } : {});

  for (const list of ['components', 'jobs', 'cron', 'smoke', 'checks', 'needs'] as const) unique(list, spec[list]);
  const pairs = entries(spec.env).filter(([{ name, generate }]) => name && generate?.kind === 'keypair');
  unique('env', spec.env, new Map(pairs.reverse().map(([{ name }, at]) => [name + '_PUBLIC', `/spec/env/${at}/name`])));
  unique('access/roles', spec.access?.roles);
  unique('ai/classes', spec.ai?.classes);
  unique('events/emits', spec.events?.emits);
  unique('desktop/shortcuts', spec.desktop?.shortcuts, undefined, 'id');

  /** Everything that has a name in the app's environment, with the place that gives it. */
  const taken = new Map<string, string>([...platform].map(name => [name, name]));
  function settings(list: string, given: Spec['env'], names = taken): void {
    for (const [{ name, generate }, at] of entries(given)) {
      if (!name) continue;
      const path = `${list}/${at}/name`;
      if (platform.has(name)) clash(path, name);
      else if (name.startsWith(platformPrefix)) {
        if (isOld) report('reserved_env_name', path, { prefix: platformPrefix });
        else clash(path, platformPrefix + '*');
      }
      for (const variable of generate?.kind === 'keypair' ? [name, name + '_PUBLIC'] : [name]) {
        if (!names.has(variable)) names.set(variable, '/spec/' + path);
      }
    }
  }
  settings('env', spec.env);
  // The settings of the chosen environment are in `spec` already.
  const others = spec === source ? taken : new Map<string, string>();
  for (const [name, { env, components, cron }] of members(source.environments)) {
    const place = `environments/${name}/`;
    unique(place + 'env', env);
    unique(place + 'components', components);
    unique(place + 'cron', cron);
    settings(place + 'env', env, others);
  }
  for (const [name, { needs, components }] of members(source.targets)) {
    unique(`targets/${name}/needs`, needs);
    unique(`targets/${name}/components`, components);
  }
  for (const [{ name }, at] of entries(spec.components)) {
    if (name && platform.has(asVariable(name))) clash(`components/${at}/name`, asVariable(name));
  }
  for (const [{ name }, at] of entries(spec.access?.roles)) {
    if (name && builtInRoles.includes(name)) clash(`access/roles/${at}/name`, name);
  }

  const seen = new Set<string>();
  for (const [need, at] of entries(spec.needs)) {
    for (const [block, is] of short) {
      if (spec.dependencies?.[block] && is(need)) report('need_declared_twice', `needs/${at}`, { other: '/spec/dependencies/' + block });
    }
    const { name, type } = need;
    if (!name || !type || seen.has(name)) continue;
    seen.add(name);
    const path = `needs/${at}/name`;
    for (const ending of endings[type]!) {
      const variable = asVariable(name) + ending;
      const other = taken.get(variable);
      if (other === undefined) taken.set(variable, '/spec/' + path);
      else clash(path, other, ending);
    }
  }
}
