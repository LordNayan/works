// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { compareText, issueOf, newestAppSpecVersion, type AppIssue, type AppIssueCode } from './issues.js';
import source from './schema.json';

type Primitive = string | number | boolean;

/** The part of JSON Schema that the schema of this package uses. A test keeps it to that. */
interface Schema {
  readonly $ref?: string;
  readonly type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  readonly enum?: readonly Primitive[];
  readonly const?: Primitive;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false | Schema;
  readonly propertyNames?: { readonly pattern: string };
  readonly items?: Schema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly pattern?: string;
  readonly not?: { readonly pattern: string };
  /** One schema for each kind of need. The `type` decides. */
  readonly oneOf?: readonly Schema[];
  /** Schemas of different types. */
  readonly anyOf?: readonly Schema[];
  /** The version of the format that brought this field. */
  readonly 'x-since'?: number;
  /** Code of an issue for a text of the wrong form, and for an unknown field. */
  readonly 'x-code'?: AppIssueCode;
  readonly 'x-unknown'?: AppIssueCode;
}

/** An issue. For an unknown field also the schema of its block, so that `withHint` can look for a similar name. */
export interface Finding {
  readonly issue: AppIssue;
  readonly block?: Schema;
}

interface KnownFields {
  readonly list: string;
  readonly letters: readonly (readonly [name: string, letters: readonly string[]])[];
}

/** The JSON Schema of the document, for editors and for other checks. */
export const appDocumentSchema: Readonly<Record<string, unknown>> = source;

const root = source as unknown as Schema & { readonly $defs: Readonly<Record<string, Schema>> };
const patterns = new Map<string, RegExp>();
const knownFields = new Map<Schema, KnownFields>();
const names = {
  object: 'a block with fields', array: 'a list', string: 'a text', integer: 'a whole number', number: 'a number',
  boolean: '`true` or `false`',
} as const;

function matches(pattern: string, text: string): boolean {
  let compiled = patterns.get(pattern);
  if (!compiled) patterns.set(pattern, compiled = new RegExp(pattern, 'u'));
  return compiled.test(text);
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  Object.prototype.toString.call(value) === '[object Object]';

function hasType(type: Schema['type'], value: unknown): boolean {
  if (type === 'object') return isObject(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return Number.isFinite(value);
  return typeof value === type;
}

/** Write one step of a JSON Pointer. */
export function step(key: string | number): string {
  const text = String(key);
  return '/' + (/[~/]/.test(text) ? text.replaceAll('~', '~0').replaceAll('/', '~1') : text);
}

function distance(a: readonly string[], b: readonly string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (const [i, letter] of a.entries()) {
    const next = [i + 1];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (letter === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

const lettersOf = (text: string): string[] => [...text.replace(/[A-Z]/g, letter => letter.toLowerCase())];

/** The fields of a block in the order of their names. Every block is prepared only once. */
function known(block: Schema): KnownFields {
  let prepared = knownFields.get(block);
  if (!prepared) {
    const names = Object.keys(block.properties ?? {}).sort(compareText);
    prepared = { list: names.join(', '), letters: names.map(name => [name, lettersOf(name)]) };
    knownFields.set(block, prepared);
  }
  return prepared;
}

/** Name the known field that is written most alike, without letter case. At most a third of it may differ. */
export function withHint({ issue, block }: Finding): AppIssue {
  if (!block) return issue;
  const given = lettersOf(String(issue.params['name']));
  let closest: string | undefined;
  let least = Infinity;
  for (const [name, letters] of known(block).letters) {
    const most = Math.ceil(letters.length / 3);
    if (Math.abs(letters.length - given.length) > most) continue;
    const found = distance(given, letters);
    if (found <= most && found < least) [closest, least] = [name, found];
  }
  return closest === undefined ? issue : issueOf(issue.code, issue.path, { ...issue.params, closest });
}

const highestVersion = 1000;

/** The version that a document states. Undefined when the statement is no version. */
export function appSpecVersionOf(document: unknown): number | undefined {
  const spec = isObject(document) ? document['spec'] : undefined;
  const version = isObject(spec) ? spec['appSpecVersion'] : undefined;
  if (version === undefined) return 1;
  if (!Number.isInteger(version)) return undefined;
  return version as number >= 1 && version as number <= highestVersion ? version as number : undefined;
}

/**
 * The environments of a document with their names, in the order of the names. A key that starts with `x-` is a note of
 * the author. Nobody has checked it and nothing may act on it, so it is left out. Check the document first.
 */
export function environmentsOf(document: unknown): (readonly [name: string, environment: Record<string, unknown>])[] {
  const spec = isObject(document) ? document['spec'] : undefined;
  const environments = isObject(spec) ? spec['environments'] : undefined;
  return Object.entries(isObject(environments) ? environments : {})
    .filter((entry): entry is [string, Record<string, unknown>] => !entry[0].startsWith('x-') && isObject(entry[1]))
    .sort(([a], [b]) => compareText(a, b));
}

/**
 * Whether a setting of `env` is a secret. A generated value always is, so never read the field `secret` alone. If that
 * field is not a plain `false`, the setting counts as a secret.
 */
export function isSecretSetting(setting: unknown): boolean {
  if (!isObject(setting)) return false;
  return setting['generate'] !== undefined || setting['secret'] !== undefined && setting['secret'] !== false;
}

export interface CheckedForm {
  /** What is wrong, not sorted. */
  readonly findings: Finding[];
  /** The fields that the schema knows. A value that is wrong is null here, so that no rule judges it again. */
  readonly value: unknown;
}

/** Compare a document with the schema. */
export function checkForm(document: unknown): CheckedForm {
  const findings: Finding[] = [];
  const version = appSpecVersionOf(document) ?? newestAppSpecVersion;
  function report(...issue: Parameters<typeof issueOf>): null {
    findings.push({ issue: issueOf(...issue) });
    return null;
  }

  /** Whether the value lies between both limits. */
  function range(path: string, what: string, value: number, least = -Infinity, most = Infinity): boolean {
    if (value < least) report('out_of_range', path, { what, bound: 'at least', limit: least });
    if (value > most) report('out_of_range', path, { what, bound: 'at most', limit: most });
    return value >= least && value <= most;
  }

  function unknown(schema: Schema, key: string, path: string): void {
    if (version > newestAppSpecVersion) report('unknown_field_newer_version', path, { name: key });
    else if (schema['x-unknown']) report(schema['x-unknown'], path, { name: key, allowed: known(schema).list });
    else findings.push({ issue: issueOf('unknown_field', path, { name: key }), block: schema });
  }

  function fields(schema: Schema, value: Record<string, unknown>, path: string): unknown {
    const checked: [string, unknown][] = [];
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(value, name)) report('required', path + step(name), { name });
    }
    for (const [key, child] of Object.entries(value)) {
      const place = path + step(key);
      const own = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
      if (own && (own['x-since'] ?? 1) > version) {
        checked.push([key, report('needs_spec_version_2', place, { name: key }, { path: '/spec/appSpecVersion', value: 2 })]);
      } else if (own) checked.push([key, visit(own, child, place)]);
      // A note of the author, also where the keys are names, such as those of environments. Nothing may act on it.
      else if (key.startsWith('x-') || schema.additionalProperties === undefined) continue;
      else if (schema.additionalProperties === false) unknown(schema, key, place);
      else if (schema.propertyNames && !matches(schema.propertyNames.pattern, key)) report('pattern', place);
      else checked.push([key, visit(schema.additionalProperties, child, place)]);
    }
    return Object.fromEntries(checked);
  }

  function visit(schema: Schema, value: unknown, path: string): unknown {
    if (schema.$ref) return visit(root.$defs[schema.$ref.slice('#/$defs/'.length)]!, value, path);
    if (schema.anyOf) {
      const fitting = schema.anyOf.find(one => hasType(one.type, value));
      if (fitting) return visit(fitting, value, path);
      return report('invalid_type', path, { expected: schema.anyOf.map(one => names[one.type!]).join(' or ') });
    }
    if (schema.oneOf) {
      if (!isObject(value)) return report('invalid_type', path, { expected: names.object });
      if (!Object.hasOwn(value, 'type')) return report('required', path + '/type', { name: 'type' });
      const kinds = schema.oneOf.map(one => one.properties!['type']!.const);
      const chosen = schema.oneOf[kinds.indexOf(value['type'] as Primitive)];
      return chosen ? visit(chosen, value, path) : report('invalid_enum', path + '/type', { allowed: kinds.join(', ') });
    }
    const allowed = schema.enum ?? (schema.const === undefined ? undefined : [schema.const]);
    if (allowed) {
      // The number 404 and the text "404" are one word.
      if (allowed.includes(value as Primitive)) return allowed.includes(String(value)) ? String(value) : value;
      const names = [...new Set(allowed.map(String))].join(', ');
      // YAML reads a version without quotes as a number.
      const meant = allowed.find(one => typeof value === 'number' && typeof one === 'string' && Number(one) === value);
      if (meant === undefined) return report('invalid_enum', path, { allowed: names });
      return report('invalid_enum', path, { allowed: names, quoted: `"${meant}"` }, { path, value: String(meant) });
    }
    if (!schema.type) return value;
    if (!hasType(schema.type, value)) return report('invalid_type', path, { expected: names[schema.type] });
    if (typeof value === 'number') return range(path, 'number', value, schema.minimum, schema.maximum) ? value : null;
    if (typeof value === 'string') {
      if (!range(path, 'number of characters', [...value].length, schema.minLength, schema.maxLength)) return null;
      const wrong = schema.pattern && !matches(schema.pattern, value) || schema.not && matches(schema.not.pattern, value);
      return wrong ? report(schema['x-code'] ?? 'pattern', path) : value;
    }
    if (Array.isArray(value)) {
      range(path, 'number of entries', value.length, schema.minItems, schema.maxItems);
      return value.map((entry, at) => visit(schema.items!, entry, path + step(at)));
    }
    return isObject(value) ? fields(schema, value, path) : value;
  }

  const value = visit(root, document, '');
  if (version > newestAppSpecVersion) {
    report('newer_version_not_effective', '/spec/appSpecVersion', { version, newest: newestAppSpecVersion });
  }
  return { findings, value };
}
