import {
    Document,
    isCollection,
    isMap,
    isScalar,
    parseDocument,
    stringify,
    visit,
    type Pair,
    type Scalar,
    type YAMLMap,
} from 'yaml';
import { parseWorksYaml } from './works-yaml';

/**
 * Change a few fields of a `.works/works.yml` and keep everything else of its TEXT.
 *
 * The App Blueprint apply writes a Blueprint's `.works/works.yml` into a Work Repository
 * with only the platform-owned fields set (`spec.source`, `spec.blueprint.sha`, and for a
 * Link the GAP-02 adaptations). Re-serialising the parsed object (`yaml.stringify`) drops
 * every comment — the `# verified:` provenance notes a Blueprint carries — and even
 * `Document#toString()` re-folds long plain scalars and re-spaces flow collections. So
 * each change is spliced into the original text at the source range of the node it
 * touches, and nothing outside those ranges moves.
 *
 * Every result is checked: it must parse to exactly `expected` (the document the caller
 * computed the old way). A change this splicer does not handle, or a result that does not
 * parse to `expected`, falls back to editing a `yaml` Document (comments kept, layout
 * re-rendered), and a fallback that still disagrees falls back to `yaml.stringify` of
 * `expected` — so the DATA written is always exactly what the caller asked for.
 */

/** One field to set; `value: undefined` deletes it. Paths are mapping keys only. */
export interface WorksYamlChange {
    readonly path: readonly string[];
    readonly value: unknown;
}

const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** A change the splicer does not handle; the caller falls back to a Document edit. */
class UnsupportedYamlEdit extends Error {}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A deep copy without `undefined` values (`yaml` never writes them either). */
function clean(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(clean);
    }
    if (value instanceof Date) {
        return value;
    }
    if (isPlainObject(value)) {
        const out: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(value)) {
            if (inner === undefined) continue;
            out[key] = clean(inner);
        }
        return out;
    }
    return value;
}

/** Canonical JSON (sorted keys): the equality every check here uses. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonical).join(',')}]`;
    }
    // Before the object case: a Date is an object with no own keys.
    if (value instanceof Date) {
        return JSON.stringify(value.toISOString());
    }
    if (isPlainObject(value)) {
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
            .join(',')}}`;
    }
    return value === undefined ? 'undefined' : (JSON.stringify(value) ?? String(value));
}

function sameValue(left: unknown, right: unknown): boolean {
    return canonical(clean(left)) === canonical(clean(right));
}

function keyOf(pair: Pair): string | null {
    if (isScalar(pair.key)) {
        return pair.key.value === null || pair.key.value === undefined
            ? null
            : String(pair.key.value);
    }
    return typeof pair.key === 'string' ? pair.key : null;
}

function findPair(map: YAMLMap, key: string): Pair | undefined {
    return (map.items as Pair[]).find((pair) => keyOf(pair) === key);
}

function parseStrict(text: string): Document.Parsed {
    const doc = parseDocument(text);
    if (doc.errors.length > 0) {
        throw new UnsupportedYamlEdit('unparseable');
    }
    return doc;
}

/** Does any mapping in the document carry a prototype-polluting key? */
function hasDangerousKey(doc: Document): boolean {
    let found = false;
    visit(doc, {
        Pair(_, pair) {
            const key = keyOf(pair as Pair);
            if (key !== null && DANGEROUS_KEYS.has(key)) {
                found = true;
                return visit.BREAK;
            }
            return undefined;
        },
    });
    return found;
}

function splice(text: string, start: number, end: number, replacement: string): string {
    return text.slice(0, start) + replacement + text.slice(end);
}

function lineStartOf(text: string, offset: number): number {
    return text.lastIndexOf('\n', offset - 1) + 1;
}

/** The offset just past the newline that ends the line `offset` is on (or the text end). */
function lineEndAfter(text: string, offset: number): number {
    if (offset > 0 && text[offset - 1] === '\n') {
        return offset;
    }
    const newline = text.indexOf('\n', offset);
    return newline === -1 ? text.length : newline + 1;
}

/** Where a pair's text ends: its value's node end, else its key's. */
function pairEnd(pair: Pair): number {
    const value = pair.value as { range?: [number, number, number] } | null;
    if (value?.range) {
        return value.range[2];
    }
    const key = pair.key as { range?: [number, number, number] } | null;
    if (key?.range) {
        return key.range[2];
    }
    throw new UnsupportedYamlEdit('pair without a source range');
}

/** The indentation of a block-mapping key, which must be the first thing on its line. */
function keyIndent(text: string, pair: Pair): { lineStart: number; indent: string } {
    const key = pair.key as { range?: [number, number, number] } | null;
    if (!key?.range) {
        throw new UnsupportedYamlEdit('key without a source range');
    }
    const lineStart = lineStartOf(text, key.range[0]);
    const indent = text.slice(lineStart, key.range[0]);
    if (!/^ *$/.test(indent)) {
        throw new UnsupportedYamlEdit('key is not the first thing on its line');
    }
    return { lineStart, indent };
}

function renderScalar(value: unknown, type: Scalar['type'] | undefined): string {
    if (typeof value === 'string') {
        if (type === 'QUOTE_SINGLE') {
            return `'${value.replace(/'/g, "''")}'`;
        }
        if (type === 'QUOTE_DOUBLE') {
            return JSON.stringify(value);
        }
    }
    const rendered = stringify(value, { lineWidth: 0 }).trimEnd();
    return rendered.includes('\n') ? JSON.stringify(value) : rendered;
}

function renderFlow(value: unknown): string {
    const doc = new Document(value);
    if (isCollection(doc.contents)) {
        doc.contents.flow = true;
    }
    const rendered = doc.toString({ lineWidth: 0, flowCollectionPadding: true }).trimEnd();
    if (rendered.includes('\n')) {
        throw new UnsupportedYamlEdit('flow rendering spans lines');
    }
    return rendered;
}

function renderBlockPair(key: string, value: unknown, indent: string): string {
    return `${stringify({ [key]: value }, { lineWidth: 0 })
        .trimEnd()
        .split('\n')
        .map((line) => `${indent}${line}`)
        .join('\n')}\n`;
}

/** The JS value at `path` in a parsed document (`undefined` when absent). */
function valueAt(text: string, path: readonly string[]): unknown {
    let cursor: unknown = parseWorksYaml(text);
    for (const segment of path) {
        if (!isPlainObject(cursor) || !Object.prototype.hasOwnProperty.call(cursor, segment)) {
            return undefined;
        }
        cursor = cursor[segment];
    }
    return cursor;
}

/** Add `key: value` to a mapping (after its last pair, at its indentation). */
function addPair(text: string, map: YAMLMap, key: string, value: unknown): string {
    if (map.flow) {
        const range = (map as { range?: [number, number, number] }).range;
        if (!range) throw new UnsupportedYamlEdit('flow mapping without a source range');
        const next = { ...(map.toJSON() as Record<string, unknown>), [key]: value };
        return splice(text, range[0], range[1], renderFlow(next));
    }
    const pairs = map.items as Pair[];
    if (pairs.length === 0) {
        throw new UnsupportedYamlEdit('empty block mapping');
    }
    const { indent } = keyIndent(text, pairs[0]);
    const at = lineEndAfter(text, pairEnd(pairs[pairs.length - 1]));
    const prefix = at === text.length && !text.endsWith('\n') && text.length > 0 ? '\n' : '';
    return splice(text, at, at, prefix + renderBlockPair(key, value, indent));
}

/** Remove one pair, with the comment lines directly above it. */
function deletePair(text: string, map: YAMLMap, pair: Pair): string {
    const key = keyOf(pair);
    if (map.flow) {
        const range = (map as { range?: [number, number, number] }).range;
        if (!range || key === null) throw new UnsupportedYamlEdit('flow mapping without a range');
        const next = { ...(map.toJSON() as Record<string, unknown>) };
        delete next[key];
        return splice(text, range[0], range[1], renderFlow(next));
    }
    if ((map.items as Pair[]).length === 1) {
        throw new UnsupportedYamlEdit('would empty a block mapping');
    }
    const { lineStart, indent } = keyIndent(text, pair);
    let start = lineStart;
    // The comment lines immediately above belong to this key (`yaml`'s `commentBefore`).
    while (start > 0) {
        const previousStart = lineStartOf(text, start - 1);
        const line = text.slice(previousStart, start - 1);
        if (!line.startsWith(indent) || !line.slice(indent.length).startsWith('#')) {
            break;
        }
        start = previousStart;
    }
    return splice(text, start, lineEndAfter(text, pairEnd(pair)), '');
}

/** Replace a pair's whole value (a block collection, or a scalar by something else). */
function replacePairValue(text: string, map: YAMLMap, pair: Pair, value: unknown): string {
    const node = pair.value as { range?: [number, number, number]; flow?: boolean } | null;
    if (node?.range && (node.flow === true || isScalar(node))) {
        // An inline value (a scalar or a flow collection) is replaced where it stands.
        const inline =
            Array.isArray(value) || isPlainObject(value)
                ? renderFlow(value)
                : renderScalar(value, undefined);
        return splice(text, node.range[0], node.range[1], inline);
    }
    if (map.flow) {
        throw new UnsupportedYamlEdit('block value inside a flow mapping');
    }
    const key = keyOf(pair);
    if (key === null) throw new UnsupportedYamlEdit('pair without a key');
    const { lineStart, indent } = keyIndent(text, pair);
    return splice(
        text,
        lineStart,
        lineEndAfter(text, pairEnd(pair)),
        renderBlockPair(key, value, indent),
    );
}

/** Nest `value` under `path` (`['a','b'], 1` ⇒ `{ a: { b: 1 } }`). */
function nest(path: readonly string[], value: unknown): unknown {
    return path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
}

/** One change, spliced into the text. Throws {@link UnsupportedYamlEdit} when it cannot. */
function setAt(text: string, path: readonly string[], rawValue: unknown): string {
    if (path.length === 0) {
        throw new UnsupportedYamlEdit('empty path');
    }
    const value = clean(rawValue);
    const parent = parentMapOf(text, path, value);
    return typeof parent === 'string' ? parent : setLeaf(text, parent, path, value);
}

/**
 * The mapping that holds `path`'s last key. A step that is missing, or is not a mapping,
 * is settled here — the whole remaining value added or put in its place (nothing to do
 * for a deletion) — and the new TEXT is answered instead.
 */
function parentMapOf(text: string, path: readonly string[], value: unknown): YAMLMap | string {
    const doc = parseStrict(text);
    if (!isMap(doc.contents)) {
        throw new UnsupportedYamlEdit('the document is not a mapping');
    }
    let map: YAMLMap = doc.contents;
    for (let index = 0; index < path.length - 1; index += 1) {
        const pair = findPair(map, path[index]);
        if (pair && isMap(pair.value)) {
            map = pair.value;
            continue;
        }
        if (value === undefined) {
            return text;
        }
        const nested = nest(path.slice(index + 1), value);
        return pair
            ? replacePairValue(text, map, pair, nested)
            : addPair(text, map, path[index], nested);
    }
    return map;
}

/** Set (or, for `undefined`, delete) `path`'s last key inside `map`. */
function setLeaf(text: string, map: YAMLMap, path: readonly string[], value: unknown): string {
    const pair = findPair(map, path[path.length - 1]);
    if (!pair) {
        return value === undefined ? text : addPair(text, map, path[path.length - 1], value);
    }
    if (value === undefined) {
        return deletePair(text, map, pair);
    }
    return sameValue(valueAt(text, path), value) ? text : replaceLeaf(text, map, pair, path, value);
}

/** Put `value` in place of an existing pair's different value, in the narrowest way. */
function replaceLeaf(
    text: string,
    map: YAMLMap,
    pair: Pair,
    path: readonly string[],
    value: unknown,
): string {
    const current = pair.value;
    if (isPlainObject(value) && isMap(current) && !current.flow) {
        return setFields(text, path, value);
    }
    if (!isPlainObject(value) && !Array.isArray(value) && isScalar(current) && current.range) {
        return splice(text, current.range[0], current.range[1], renderScalar(value, current.type));
    }
    return replacePairValue(text, map, pair, value);
}

/** A block mapping set field by field, so comments on the fields that stay are kept. */
function setFields(text: string, path: readonly string[], value: Record<string, unknown>): string {
    let next = text;
    for (const [field, inner] of Object.entries(value)) {
        next = setAt(next, [...path, field], inner);
    }
    const now = valueAt(next, path);
    const stale = isPlainObject(now)
        ? Object.keys(now).filter((field) => !Object.prototype.hasOwnProperty.call(value, field))
        : [];
    for (const field of stale) {
        next = setAt(next, [...path, field], undefined);
    }
    return next;
}

/** The Document fallback: comments kept, layout re-rendered by `yaml`. */
function editDocument(text: string, changes: readonly WorksYamlChange[]): string {
    const doc = parseStrict(text);
    visit(doc, {
        Pair(_, pair) {
            const key = keyOf(pair as Pair);
            return key !== null && DANGEROUS_KEYS.has(key) ? visit.REMOVE : undefined;
        },
    });
    for (const change of changes) {
        const value = clean(change.value);
        if (value === undefined) {
            doc.deleteIn(change.path as string[]);
        } else {
            doc.setIn(change.path as string[], value);
        }
    }
    return doc.toString({ lineWidth: 0 });
}

function parsesTo(text: string, expected: unknown): boolean {
    try {
        return sameValue(parseWorksYaml(text), expected);
    } catch {
        return false;
    }
}

/**
 * Apply `changes` to `text`, keeping every byte outside the changed nodes, and return a
 * text that parses to exactly `expected` (see the module comment for the fallbacks). A
 * document with a prototype-polluting key is never spliced: the Document fallback drops
 * those keys.
 */
export function patchWorksYamlText(
    text: string,
    changes: readonly WorksYamlChange[],
    expected: unknown,
): string {
    const target = clean(expected);
    try {
        const doc = parseStrict(text);
        if (!hasDangerousKey(doc)) {
            let next = text;
            for (const change of changes) {
                next = setAt(next, change.path, change.value);
            }
            if (parsesTo(next, target)) {
                return next;
            }
        }
    } catch {
        // Unsupported by the splicer: the Document fallback below.
    }
    try {
        const edited = editDocument(text, changes);
        if (parsesTo(edited, target)) {
            return edited;
        }
    } catch {
        // Not even a Document edit: the plain rendering below.
    }
    return stringify(target);
}
