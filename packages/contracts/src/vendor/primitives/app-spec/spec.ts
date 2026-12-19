// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { compareText } from './issues.js';

/**
 * A field of a document after the check of its form. Undefined: it is not there. Null: it is there, but it is wrong and
 * has an issue already, so a rule must not guess what was meant.
 */
export type Field<T> = T | null | undefined;

export type List<T> = Field<readonly Field<T>[]>;

export const isThere = (value: unknown): boolean => value !== undefined;

/** Whether the name of every entry is known. */
export const everyHasName = (list: List<Named>): boolean =>
  list !== null && (list ?? []).every(entry => entry?.name);

/** The first entry with each name. */
export function byName<T extends Named>(list: List<T>): Map<string, T> {
  const found = new Map<string, T>();
  for (const [entry] of entries(list)) if (entry.name && !found.has(entry.name)) found.set(entry.name, entry);
  return found;
}

/** The correct entries of a list with their positions. */
export function entries<T>(list: Field<readonly Field<T>[]>): (readonly [entry: T, at: number])[] {
  return (list ?? []).flatMap((entry, at) => entry === null || entry === undefined ? [] : [[entry, at] as const]);
}

/** The correct blocks whose keys are names, in the order of the names. */
export function members<T>(blocks: Field<Readonly<Record<string, Field<T>>>>): (readonly [name: string, block: T])[] {
  return Object.entries(blocks ?? {})
    .flatMap(([name, block]) => block === null || block === undefined ? [] : [[name, block] as const])
    .sort(([a], [b]) => compareText(a, b));
}

export interface Named {
  readonly name: Field<string>;
}

export interface Call {
  readonly name: Field<string>;
  readonly component: Field<string>;
  readonly command: Field<unknown>;
  readonly http: Field<{ readonly authEnv: Field<string> }>;
}

export interface Probe {
  readonly http: Field<string>;
  readonly tcp: Field<true>;
}

export interface Component {
  readonly name: Field<string>;
  readonly role: Field<'web' | 'worker'>;
  readonly port: Field<number>;
  readonly replicas: Field<number>;
  readonly probes: Field<Readonly<Record<string, Field<Probe>>>>;
  readonly resources: Field<Readonly<Record<'cpu' | 'memory' | 'cpuLimit' | 'memoryLimit', Field<string>>>>;
  readonly volumes: List<{ readonly size: Field<string> }>;
}

export interface Setting {
  readonly name: Field<string>;
  readonly secret: Field<boolean>;
  readonly phase: Field<'runtime' | 'build' | 'both'>;
  readonly value: Field<string>;
  readonly from: Field<string>;
  readonly template: Field<string>;
  readonly generate: Field<{
    readonly kind: Field<'base64' | 'hex' | 'chars' | 'uuid' | 'keypair'>;
    readonly bytes: Field<number>;
    readonly length: Field<number>;
    readonly alphabet: Field<'alnum' | 'alnum-symbols' | 'hex-lower' | 'base64url'>;
    readonly keypair: Field<Readonly<Record<'type' | 'format' | 'passwordEnv', Field<string>>>>;
  }>;
  readonly prompt: Field<{ readonly example: Field<string> }>;
  readonly validate: Field<Readonly<Record<'length' | 'minLength' | 'maxLength', Field<number>>> & { readonly pattern: Field<string> }>;
}

export interface DependencyBlock {
  readonly directUrl?: Field<boolean>;
  readonly buckets?: List<string>;
  readonly publicBuckets?: List<string>;
}

export interface Need {
  readonly name: Field<string>;
  readonly type: Field<string>;
  readonly engines: List<string>;
  readonly purpose: Field<string>;
  readonly public: Field<boolean>;
  readonly consumer: Field<{ readonly path: Field<string> }>;
  readonly hosts: List<string | Readonly<Record<'host' | 'purpose', Field<string>>>>;
}

/** A form of the app with its own block. */
export interface Form {
  readonly form: Field<'container' | 'worker' | 'static'>;
  readonly worker: Field<object>;
  readonly static: Field<object>;
}

export interface Access {
  readonly default: Field<'members' | 'invited' | 'signed-in' | 'public'>;
  readonly publicRoutes: List<{ readonly path: Field<string>; readonly methods: List<string>; readonly tokenOnly: Field<boolean> }>;
  readonly roles: List<{ readonly name: Field<string> }>;
  readonly signIn: Field<{ readonly mode: Field<string>; readonly headers: Field<object>; readonly oidc: Field<object> }>;
  readonly foreignOrigins: List<string>;
  readonly frameable: List<string>;
  readonly resourcePolicy: Field<'same-origin' | 'cross-origin'>;
  readonly cors: Field<'gateway' | 'app'>;
  readonly adminsMayOpen: Field<boolean>;
}

type Build = NonNullable<Spec['build']>;

/** The fields that the rules read. */
export interface Spec {
  readonly source: Field<{ readonly relation: Field<'fork' | 'private-copy' | 'link'>; readonly upstream: Field<unknown> }>;
  readonly license: Field<Readonly<Record<'spdx' | 'class' | 'sourceOfferUrl', Field<string>>>>;
  readonly runtime: Field<Form & { readonly alternatives: List<Form> }>;
  readonly build: Field<{
    readonly strategy: Field<'dockerfile' | 'image' | 'auto' | 'none'>;
    readonly image: Field<string>;
    readonly args: List<Readonly<Record<'name' | 'value' | 'fromEnv', Field<string>>>>;
    readonly resources: Field<{ readonly memory: Field<string> }>;
  }>;
  readonly components: List<Component>;
  readonly dependencies: Field<Readonly<Record<'postgres' | 'redis' | 'objectStorage' | 'smtp', Field<DependencyBlock>>>>;
  readonly needs: List<Need>;
  readonly env: List<Setting>;
  readonly jobs: List<Call>;
  readonly cron: List<Call & { readonly schedule: Field<string> }>;
  readonly smoke: List<Call>;
  readonly checks: List<{ readonly name: Field<string>; readonly required: Field<boolean> }>;
  readonly domains: Field<{ readonly primaryComponent: Field<string>; readonly publicUrlEnv: List<string> }>;
  readonly upstreamSync: Field<{ readonly schedule: Field<string> }>;
  readonly upstreamPullRequests: Field<Readonly<Record<'enabled' | 'requireApproval', Field<boolean>>>>;
  readonly access: Field<Access>;
  readonly ai: Field<{ readonly classes: List<Readonly<Record<'name' | 'purpose', Field<string>>>> }>;
  readonly connections: List<Readonly<Record<'provider' | 'purpose', Field<string>>> & { readonly as: Field<'person' | 'app'>; readonly scopes: List<string> }>;
  readonly tools: Field<{ readonly openapi: Field<string>; readonly include: List<string>; readonly mcp: Field<string> }>;
  readonly events: Field<{ readonly emits: List<object>; readonly listens: List<Readonly<Record<'name' | 'path', Field<string>>>> }>;
  readonly mail: Field<{ readonly sends: Field<boolean>; readonly receives: Field<{ readonly path: Field<string> }> }>;
  readonly desktop: Field<{ readonly abilities: List<string>; readonly shortcuts: List<object> }>;
  readonly catalog: Field<{ readonly categories: List<string> }>;
  readonly targets: Field<Readonly<Record<string, Field<{
    readonly build: Field<Pick<Build, 'args'>>; readonly needs: List<Pick<Need, 'name' | 'engines'>>; readonly components: List<Named>;
  }>>>>;
  readonly environments: Field<Readonly<Record<string, Field<{
    readonly env: List<Setting>;
    readonly access: Field<Pick<Access, 'default'>>;
    readonly components: List<Named>;
    readonly cron: List<Named>;
  }>>>>;
}
