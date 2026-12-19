// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

/** What each dependency gives to an app. */
export const outputs = {
  postgres: ['url', 'directUrl', 'host', 'port', 'database', 'user', 'password'],
  redis: ['url', 'host', 'port', 'password'],
  objectStorage: ['endpoint', 'region', 'accessKeyId', 'secretAccessKey'],
  smtp: ['host', 'port', 'user', 'password', 'from', 'secure'],
} as const;

/** The outputs that nobody else may see. An address is one of them, because it has the password inside. */
export const secretOutputs: ReadonlySet<string> =
  new Set(['url', 'directUrl', 'password', 'accessKeyId', 'secretAccessKey']);

export type Dependency = keyof typeof outputs;

/** Where a value comes from. */
export type Reference =
  | { readonly to: 'address' | 'commit' }
  | { readonly to: 'component' | 'need' | 'setting'; readonly name: string }
  | { readonly to: 'output'; readonly of: Dependency; readonly output: string };

const isName = (text: string): boolean => /^[a-z]([-a-z0-9]{0,30}[a-z0-9])?$/.test(text);

/** Read a reference such as `deps.postgres.url`. */
function read(text: string): Reference | undefined {
  const [first, second = '', ...rest] = text.split('.');
  const last = rest.join('.');
  switch (first) {
    case 'domains':
      return second === 'primary' && (last === 'url' || last === 'host') ? { to: 'address' } : undefined;
    case 'build':
      return second === 'commitSha' && !rest.length ? { to: 'commit' } : undefined;
    case 'components':
      return isName(second) && last === 'internalUrl' ? { to: 'component', name: second } : undefined;
    case 'env':
      return /^[A-Z_][A-Z0-9_]{0,127}$/.test(second) && !rest.length ? { to: 'setting', name: second } : undefined;
    case 'platform':
      return second === 'smtp' && (outputs.smtp as readonly string[]).includes(last)
        ? { to: 'output', of: second, output: last } : undefined;
    case 'deps': {
      const correct = last.startsWith('bucket.') ? isName(last.slice(7)) : /^[A-Za-z][A-Za-z0-9]*$/.test(last);
      return correct && Object.hasOwn(outputs, second) ? { to: 'output', of: second as Dependency, output: last } : undefined;
    }
    default:
      return undefined;
  }
}

/** Read what stands between `${` and `}`. This form came with version 2. Blanks in it are a mistake. */
function readNew(text: string): Reference | undefined {
  if (text === 'app.url') return { to: 'address' };
  const name = /^needs\.([^.]*)\.url$/.exec(text)?.[1];
  return name !== undefined && isName(name) ? { to: 'need', name } : undefined;
}

/** The reference in the field `from`. Undefined when it is none. */
export function referenceIn(from: string, version: number): Reference | undefined {
  const text = from.trim();
  if (version > 1 && text.startsWith('${') && text.endsWith('}')) return readNew(text.slice(2, -1));
  const found = read(text);
  return found?.to === 'setting' ? undefined : found;
}

/**
 * The references in a template, in their order, and undefined for each one that is none. Everything else is plain text,
 * also a `$` that starts no reference, because other programs use it too.
 */
export function referencesIn(template: string, version: number): (Reference | undefined)[] {
  const found: (Reference | undefined)[] = [];
  const start = version > 1 ? /\{\{|\$\{(?=\s*(?:app|needs)\.)/g : /\{\{/g;
  for (let match = start.exec(template); match; match = start.exec(template)) {
    const isNew = match[0] === '${';
    const end = template.indexOf(isNew ? '}' : '}}', start.lastIndex);
    if (end < 0) return [...found, undefined];
    const text = template.slice(start.lastIndex, end);
    found.push(isNew ? readNew(text) : read(text.trim()));
    start.lastIndex = end + (isNew ? 1 : 2);
  }
  return found;
}
