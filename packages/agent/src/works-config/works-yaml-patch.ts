import {
    Document,
    isAlias,
    isCollection,
    isMap,
    isScalar,
    isSeq,
    parseDocument,
    stringify,
    visit,
    type Pair,
    type Scalar,
    type YAMLMap,
    type YAMLSeq,
} from 'yaml';
import { appSpecVersion2OfDocument } from './schema/app-spec.validate';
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
 * touches, and nothing outside those ranges moves: in blocks, in lists (block and flow),
 * and in block texts (literal and folded), APW-18.
 *
 * A change that cannot be written so is refused with a {@link WorksYamlNotWritableError},
 * and the text is left as it was (S1 §8: "the document is never written anew"; decided by
 * the lead on 2026-12-20):
 *
 * - `aliased_value`, in every version: the path passes a YAML alias, which stands for its
 *   anchor's value, so the change would change every place that value stands. A change of
 *   the value under an anchor is written there, and every alias of it reads the new value.
 * - `not_spliceable`: the splice cannot make the change, or its result does not parse to
 *   `expected` (the document the caller computed the old way). A file of version 1 still
 *   gets the Document fallback (comments kept, layout re-rendered) as before; a file of
 *   version 2 and newer never does, as the validator's gate reads the text. Writing
 *   `expected` anew (`yaml.stringify`) is refused in every version.
 */

/** One step of a path: a mapping key, or the index of a list item (a number, or its digits). */
export type WorksYamlPathSegment = string | number;

/** One field to set; `value: undefined` deletes it. */
export interface WorksYamlChange {
    readonly path: readonly WorksYamlPathSegment[];
    readonly value: unknown;
}

/** A change refused because its path passes a YAML alias. */
export const WORKS_YAML_ALIASED_VALUE = 'aliased_value';

/** A change refused because only writing the document anew could make it. */
export const WORKS_YAML_NOT_SPLICEABLE = 'not_spliceable';

export type WorksYamlNotWritableReason =
    typeof WORKS_YAML_ALIASED_VALUE | typeof WORKS_YAML_NOT_SPLICEABLE;

/**
 * A change that cannot be written by changing the text of its node only: refused, and the
 * text is left as it was. It names the change (its `path` and the `value` that was to be
 * written; `undefined` for a removal), so a caller can show the person what to put in the
 * file themselves.
 */
export class WorksYamlNotWritableError extends Error {
    constructor(
        readonly reason: WorksYamlNotWritableReason,
        readonly path: readonly WorksYamlPathSegment[],
        readonly value: unknown,
    ) {
        super(
            reason === WORKS_YAML_ALIASED_VALUE
                ? `.works/works.yml: ${path.map(String).join('.')} is reached through a YAML alias, ` +
                      'so changing it would change every place its anchor stands; the file is left as it is'
                : `.works/works.yml: ${path.map(String).join('.')} cannot be written without writing ` +
                      'the file anew; the file is left as it is',
        );
        this.name = 'WorksYamlNotWritableError';
    }
}

/** A refused change as data a caller keeps (an Activity row, a refusal). */
export interface WorksYamlNotWritable {
    readonly reason: WorksYamlNotWritableReason;
    readonly path: readonly WorksYamlPathSegment[];
    /** The value that was to be written; absent for a removal. */
    readonly value?: unknown;
}

/** How a text is read when it is patched. */
export interface PatchWorksYamlOptions {
    /** The switch `EVER_WORKS_APP_SPEC_V2_ENABLED`; read from the environment when absent. */
    readonly appSpecV2?: boolean;
}

const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** A change the splicer does not handle; the caller falls back to a Document edit. */
class UnsupportedYamlEdit extends Error {}

type Range = [number, number, number];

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

/** The index a path step names in a list (`2` or `'2'`), or `null`. */
function indexOf(segment: WorksYamlPathSegment): number | null {
    if (typeof segment === 'number') {
        return Number.isInteger(segment) && segment >= 0 ? segment : null;
    }
    return /^(0|[1-9][0-9]*)$/.test(segment) ? Number(segment) : null;
}

function rangeOf(node: unknown): Range | null {
    const range = (node as { range?: Range } | null)?.range;
    return Array.isArray(range) ? range : null;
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

/**
 * Refuse a change whose path passes a YAML alias: a step before the last that is an alias.
 * The last step may be one (the alias itself is replaced or removed).
 */
function assertNoAliasOnPath(
    doc: Document,
    path: readonly WorksYamlPathSegment[],
    value: unknown,
): void {
    let node: unknown = doc.contents;
    for (let index = 0; index < path.length - 1; index += 1) {
        let child: unknown;
        if (isMap(node)) {
            child = findPair(node, String(path[index]))?.value;
        } else if (isSeq(node)) {
            const at = indexOf(path[index]);
            child = at === null ? undefined : node.items[at];
        }
        if (child === undefined || child === null) return;
        if (isAlias(child))
            throw new WorksYamlNotWritableError(WORKS_YAML_ALIASED_VALUE, path, value);
        node = child;
    }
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

/** The line break the line ending before `offset` uses (`\r\n` or `\n`). */
function lineBreakBefore(text: string, offset: number): string {
    return offset >= 2 && text.slice(offset - 2, offset) === '\r\n' ? '\r\n' : '\n';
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

/**
 * The indentation of a block-mapping key, which must be the first thing on its line — or,
 * for the first key of a mapping that is a list item, the first thing after the item's
 * dashes (`  - name: x`): `inline`, and `indent` is then the key's column in spaces.
 */
function keyIndent(
    text: string,
    pair: Pair,
): { lineStart: number; indent: string; keyStart: number; inline: boolean } {
    const key = pair.key as { range?: [number, number, number] } | null;
    if (!key?.range) {
        throw new UnsupportedYamlEdit('key without a source range');
    }
    const lineStart = lineStartOf(text, key.range[0]);
    const prefix = text.slice(lineStart, key.range[0]);
    if (/^ *$/.test(prefix)) {
        return { lineStart, indent: prefix, keyStart: key.range[0], inline: false };
    }
    if (/^ *(?:- +)+$/.test(prefix)) {
        return {
            lineStart,
            indent: ' '.repeat(prefix.length),
            keyStart: key.range[0],
            inline: true,
        };
    }
    throw new UnsupportedYamlEdit('key is not the first thing on its line');
}

function renderScalar(value: unknown, type: Scalar['type'] | undefined): string {
    if (typeof value === 'string') {
        // A line break inside single quotes is folded into a space: such a text is written
        // in double quotes, where `\n` stays a line break.
        if (type === 'QUOTE_SINGLE' && !/[\n\r]/.test(value)) {
            return `'${value.replace(/'/g, "''")}'`;
        }
        if (type === 'QUOTE_SINGLE' || type === 'QUOTE_DOUBLE') {
            return JSON.stringify(value);
        }
    }
    const rendered = stringify(value, { lineWidth: 0 }).trimEnd();
    return rendered.includes('\n') ? JSON.stringify(value) : rendered;
}

/** A scalar inside a flow collection, where `,[]{}` end a plain scalar. */
function renderFlowScalar(value: unknown, type: Scalar['type'] | undefined): string {
    const rendered = renderScalar(value, type);
    return typeof value === 'string' && rendered === value && /[,[\]{}]/.test(value)
        ? JSON.stringify(value)
        : rendered;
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

/** A value written inline: a scalar, or a flow collection. */
function renderInline(value: unknown, inFlow: boolean): string {
    if (Array.isArray(value) || isPlainObject(value)) {
        return renderFlow(value);
    }
    return inFlow ? renderFlowScalar(value, undefined) : renderScalar(value, undefined);
}

function renderBlockPair(key: string, value: unknown, indent: string): string {
    return `${stringify({ [key]: value }, { lineWidth: 0 })
        .trimEnd()
        .split('\n')
        .map((line) => `${indent}${line}`)
        .join('\n')}\n`;
}

/** Characters a block text cannot hold: they need a quoted text's escapes. */
const NOT_IN_BLOCK_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f\u0085\u2028\u2029\ufeff\r]/;

/**
 * A literal (`|`) or folded (`>`) block text replaced by a new value, its header and
 * content lines only. A text keeps the style when it can (a folded one when it has no
 * line break inside), else is written literal; the chomping follows the new value. Any
 * other value, or a text no block can hold, is written inline in its place.
 */
function replaceBlockText(text: string, node: Scalar, value: unknown): string {
    const range = rangeOf(node);
    if (!range) throw new UnsupportedYamlEdit('block text without a source range');
    const old = text.slice(range[0], range[1]);
    const endsWithBreak = old.endsWith('\n');
    const lineBreak = old.includes('\r\n') ? '\r\n' : '\n';
    const tail = endsWithBreak ? lineBreak : '';
    if (typeof value !== 'string' || NOT_IN_BLOCK_TEXT.test(value) || value === '') {
        return splice(text, range[0], range[1], renderScalar(value, 'QUOTE_DOUBLE') + tail);
    }
    const header = /^([|>])([+-]?)( *(?:#[^\r\n]*)?)\r?\n/.exec(old);
    const indent = /\r?\n( +)\S/.exec(old)?.[1];
    if (!header || indent === undefined || !endsWithBreak) {
        throw new UnsupportedYamlEdit('block text of a form this writer does not keep');
    }
    const trailing = /\n*$/.exec(value)?.[0].length ?? 0;
    const body = value.slice(0, value.length - trailing);
    const lines = body.split('\n');
    if (lines[0].length === 0 || /^[ \t]/.test(lines[0])) {
        // A first line that starts with a blank needs an indentation indicator.
        throw new UnsupportedYamlEdit('block text that starts with a blank');
    }
    const folded = header[1] === '>' && lines.length === 1 && !/[ \t]$/.test(body);
    const chomp = trailing === 0 ? '-' : trailing === 1 ? '' : '+';
    const content = [
        ...lines.map((line) => (line.length === 0 ? '' : `${indent}${line}`)),
        ...Array.from({ length: Math.max(0, trailing - 1) }, () => ''),
    ];
    const written = `${folded ? '>' : '|'}${chomp}${header[3]}${lineBreak}${content.join(lineBreak)}${lineBreak}`;
    return splice(text, range[0], range[1], written);
}

/** The JS value at `path` in a parsed document (`undefined` when absent). */
function valueAt(text: string, path: readonly WorksYamlPathSegment[]): unknown {
    let cursor: unknown = parseWorksYaml(text);
    for (const segment of path) {
        if (Array.isArray(cursor)) {
            const at = indexOf(segment);
            if (at === null || at >= cursor.length) return undefined;
            cursor = cursor[at];
            continue;
        }
        const key = String(segment);
        if (!isPlainObject(cursor) || !Object.prototype.hasOwnProperty.call(cursor, key)) {
            return undefined;
        }
        cursor = cursor[key];
    }
    return cursor;
}

/** The text of a new pair inside a flow mapping. */
function renderFlowPair(key: string, value: unknown): string {
    return `${renderFlowScalar(key, undefined)}: ${renderInline(value, true)}`;
}

/** Add `key: value` to a mapping (after its last pair, at its indentation). */
function addPair(text: string, map: YAMLMap, key: string, value: unknown): string {
    if (map.flow) {
        const range = rangeOf(map);
        if (!range) throw new UnsupportedYamlEdit('flow mapping without a source range');
        const last = (map.items as Pair[])[map.items.length - 1];
        const lastEnd = last ? (rangeOf(last.value) ?? rangeOf(last.key))?.[1] : undefined;
        if (lastEnd !== undefined) {
            // After the last pair: the pairs that stand keep their text.
            return splice(text, lastEnd, lastEnd, `, ${renderFlowPair(key, value)}`);
        }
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
        const range = rangeOf(map);
        if (!range || key === null) throw new UnsupportedYamlEdit('flow mapping without a range');
        const next = { ...(map.toJSON() as Record<string, unknown>) };
        delete next[key];
        return splice(text, range[0], range[1], renderFlow(next));
    }
    const pairs = map.items as Pair[];
    if (pairs.length === 1) {
        throw new UnsupportedYamlEdit('would empty a block mapping');
    }
    const { lineStart, indent, keyStart, inline } = keyIndent(text, pair);
    if (inline) {
        // The first key of a list item: the next key moves up behind the item's dash.
        const next = pairs[pairs.indexOf(pair) + 1];
        const nextKey = next ? rangeOf(next.key) : null;
        const end = lineEndAfter(text, pairEnd(pair));
        if (!nextKey || text.slice(end, nextKey[0]) !== indent) {
            throw new UnsupportedYamlEdit('first key of a list item with no plain key after it');
        }
        return splice(text, keyStart, nextKey[0], '');
    }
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
    if (node?.range && (node.flow === true || (isScalar(node) && !isBlockText(node)))) {
        // An inline value (a scalar or a flow collection) is replaced where it stands.
        return splice(text, node.range[0], node.range[1], renderInline(value, map.flow === true));
    }
    if (map.flow) {
        throw new UnsupportedYamlEdit('block value inside a flow mapping');
    }
    const key = keyOf(pair);
    if (key === null) throw new UnsupportedYamlEdit('pair without a key');
    const { lineStart, indent, keyStart, inline } = keyIndent(text, pair);
    const rendered = renderBlockPair(key, value, indent);
    return inline
        ? splice(text, keyStart, lineEndAfter(text, pairEnd(pair)), rendered.slice(indent.length))
        : splice(text, lineStart, lineEndAfter(text, pairEnd(pair)), rendered);
}

function isBlockText(node: unknown): boolean {
    return isScalar(node) && (node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED');
}

/** Nest `value` under `path` (`['a','b'], 1` ⇒ `{ a: { b: 1 } }`). */
function nest(path: readonly WorksYamlPathSegment[], value: unknown): unknown {
    return path.reduceRight<unknown>((inner, key) => ({ [String(key)]: inner }), value);
}

/** One change, spliced into the text. Throws {@link UnsupportedYamlEdit} when it cannot. */
function setAt(text: string, path: readonly WorksYamlPathSegment[], rawValue: unknown): string {
    if (path.length === 0) {
        throw new UnsupportedYamlEdit('empty path');
    }
    const value = clean(rawValue);
    const parent = parentOf(text, path, value);
    if (typeof parent === 'string') return parent;
    return isMap(parent) ? setLeaf(text, parent, path, value) : setItem(text, parent, path, value);
}

/**
 * The block or list that holds `path`'s last step. A step that is missing, or is not a
 * block or list, is settled here — the whole remaining value added or put in its place
 * (nothing to do for a deletion) — and the new TEXT is answered instead.
 */
function parentOf(
    text: string,
    path: readonly WorksYamlPathSegment[],
    value: unknown,
): YAMLMap | YAMLSeq | string {
    const doc = parseStrict(text);
    if (!isMap(doc.contents)) {
        throw new UnsupportedYamlEdit('the document is not a mapping');
    }
    let node: YAMLMap | YAMLSeq = doc.contents;
    for (let index = 0; index < path.length - 1; index += 1) {
        if (isSeq(node)) {
            const at = indexOf(path[index]);
            if (at === null) throw new UnsupportedYamlEdit('a list step that is not an index');
            const item = node.items[at];
            if (isAlias(item)) {
                throw new WorksYamlNotWritableError(WORKS_YAML_ALIASED_VALUE, path, value);
            }
            if (isMap(item) || isSeq(item)) {
                node = item;
                continue;
            }
            if (value === undefined && at >= node.items.length) return text;
            throw new UnsupportedYamlEdit('a path into a list item that is not a block or list');
        }
        const pair = findPair(node, String(path[index]));
        if (pair && isAlias(pair.value)) {
            throw new WorksYamlNotWritableError(WORKS_YAML_ALIASED_VALUE, path, value);
        }
        if (pair && (isMap(pair.value) || isSeq(pair.value))) {
            node = pair.value;
            continue;
        }
        if (value === undefined) {
            return text;
        }
        const nested = nest(path.slice(index + 1), value);
        return pair
            ? replacePairValue(text, node, pair, nested)
            : addPair(text, node, String(path[index]), nested);
    }
    return node;
}

/** Set (or, for `undefined`, delete) `path`'s last key inside `map`. */
function setLeaf(
    text: string,
    map: YAMLMap,
    path: readonly WorksYamlPathSegment[],
    value: unknown,
): string {
    const key = String(path[path.length - 1]);
    const pair = findPair(map, key);
    if (!pair) {
        return value === undefined ? text : addPair(text, map, key, value);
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
    path: readonly WorksYamlPathSegment[],
    value: unknown,
): string {
    const current = pair.value;
    if (isPlainObject(value) && isMap(current) && !current.flow) {
        return setFields(text, path, value);
    }
    if (Array.isArray(value) && value.length > 0 && isSeq(current) && !current.flow) {
        return setItems(text, path, value);
    }
    if (isBlockText(current)) {
        return replaceBlockText(text, current as Scalar, value);
    }
    if (!isPlainObject(value) && !Array.isArray(value) && isScalar(current) && current.range) {
        const rendered =
            map.flow === true
                ? renderFlowScalar(value, current.type)
                : renderScalar(value, current.type);
        return splice(text, current.range[0], current.range[1], rendered);
    }
    return replacePairValue(text, map, pair, value);
}

/** A block mapping set field by field, so comments on the fields that stay are kept. */
function setFields(
    text: string,
    path: readonly WorksYamlPathSegment[],
    value: Record<string, unknown>,
): string {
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

/** A block list set item by item: items set in place, new ones added, the rest removed. */
function setItems(text: string, path: readonly WorksYamlPathSegment[], value: unknown[]): string {
    let next = text;
    for (const [index, item] of value.entries()) {
        next = setAt(next, [...path, index], item);
    }
    const now = valueAt(next, path);
    const count = Array.isArray(now) ? now.length : 0;
    for (let index = count - 1; index >= value.length; index -= 1) {
        next = setAt(next, [...path, index], undefined);
    }
    return next;
}

/** Set (or, for `undefined`, delete) `path`'s last item inside `seq`. */
function setItem(
    text: string,
    seq: YAMLSeq,
    path: readonly WorksYamlPathSegment[],
    value: unknown,
): string {
    const at = indexOf(path[path.length - 1]);
    if (at === null) throw new UnsupportedYamlEdit('a list step that is not an index');
    if (value === undefined) {
        return at >= seq.items.length ? text : deleteItem(text, seq, at);
    }
    if (at === seq.items.length) {
        return appendItem(text, seq, value);
    }
    if (at > seq.items.length) {
        throw new UnsupportedYamlEdit('an index past the end of a list');
    }
    if (sameValue(valueAt(text, path), value)) return text;
    const item = seq.items[at];
    if (isPlainObject(value) && isMap(item) && !item.flow) {
        return setFields(text, path, value);
    }
    if (Array.isArray(value) && value.length > 0 && isSeq(item) && !item.flow) {
        return setItems(text, path, value);
    }
    if (isBlockText(item)) {
        return replaceBlockText(text, item as Scalar, value);
    }
    const range = rangeOf(item);
    const inline = isScalar(item) || isAlias(item) || (isCollection(item) && item.flow === true);
    if (!range || !inline) {
        throw new UnsupportedYamlEdit('a block item replaced by another kind of value');
    }
    const rendered =
        isScalar(item) && !Array.isArray(value) && !isPlainObject(value)
            ? seq.flow === true
                ? renderFlowScalar(value, item.type)
                : renderScalar(value, item.type)
            : renderInline(value, seq.flow === true);
    return splice(text, range[0], range[1], rendered);
}

/** The dash part of a block list item's line (`- `, or `-   ` with four-space indentation). */
function itemPrefix(text: string, item: unknown): { indent: string; dash: string } {
    const range = rangeOf(item);
    if (!range) throw new UnsupportedYamlEdit('list item without a source range');
    const lineStart = lineStartOf(text, range[0]);
    const match = /^( *)(- +)$/.exec(text.slice(lineStart, range[0]));
    if (!match) throw new UnsupportedYamlEdit('list item that is not alone behind its dash');
    return { indent: match[1], dash: match[2] };
}

/** Add an item after the last one of a list. */
function appendItem(text: string, seq: YAMLSeq, value: unknown): string {
    const range = rangeOf(seq);
    if (!range) throw new UnsupportedYamlEdit('list without a source range');
    const last = seq.items[seq.items.length - 1];
    if (seq.flow) {
        const lastRange = rangeOf(last);
        return lastRange
            ? splice(text, lastRange[1], lastRange[1], `, ${renderInline(value, true)}`)
            : splice(text, range[0], range[1], renderFlow([...(seq.toJSON() as unknown[]), value]));
    }
    const { indent, dash } = itemPrefix(text, seq.items[0]);
    const lastRange = rangeOf(last);
    if (!lastRange) throw new UnsupportedYamlEdit('list item without a source range');
    const at = lineEndAfter(text, lastRange[1]);
    const lineBreak = lineBreakBefore(text, at);
    const lines =
        Array.isArray(value) || isPlainObject(value)
            ? stringify(value, { lineWidth: 0 }).trimEnd().split('\n')
            : [renderScalar(value, undefined)];
    const written = lines
        .map((line, index) =>
            index === 0 ? `${indent}${dash}${line}` : `${indent}${' '.repeat(dash.length)}${line}`,
        )
        .join(lineBreak);
    const prefix = at === text.length && !text.endsWith('\n') ? lineBreak : '';
    return splice(text, at, at, `${prefix}${written}${lineBreak}`);
}

/** Remove one item of a list, with the comment lines directly above it. */
function deleteItem(text: string, seq: YAMLSeq, at: number): string {
    const item = seq.items[at];
    const range = rangeOf(item);
    if (!range) throw new UnsupportedYamlEdit('list item without a source range');
    if (seq.flow) {
        if (seq.items.length === 1) {
            const own = rangeOf(seq);
            if (!own) throw new UnsupportedYamlEdit('list without a source range');
            return splice(text, own[0], own[1], '[]');
        }
        const next = rangeOf(seq.items[at + 1]);
        if (next) return splice(text, range[0], next[0], '');
        const previous = rangeOf(seq.items[at - 1]);
        if (!previous) throw new UnsupportedYamlEdit('list item without a source range');
        return splice(text, previous[1], range[1], '');
    }
    if (seq.items.length === 1) {
        throw new UnsupportedYamlEdit('would empty a block list');
    }
    const { indent } = itemPrefix(text, item);
    let start = lineStartOf(text, range[0]);
    while (start > 0) {
        const previousStart = lineStartOf(text, start - 1);
        const line = text.slice(previousStart, start - 1);
        if (!line.startsWith(indent) || !line.slice(indent.length).startsWith('#')) {
            break;
        }
        start = previousStart;
    }
    return splice(text, start, lineEndAfter(text, range[1]), '');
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
            doc.deleteIn(change.path as unknown[]);
        } else {
            doc.setIn(change.path as unknown[], value);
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
 * Whether the validator's gate reads a text as version 2 or newer (S1 §1): the switch on,
 * and `spec.appSpecVersion` above 1 or a statement that is not a version.
 */
function readsAsVersion2(
    document: Document.Parsed | null,
    options: PatchWorksYamlOptions,
): boolean {
    if (document === null) return false;
    try {
        return appSpecVersion2OfDocument(document, { appSpecV2: options.appSpecV2 }) !== null;
    } catch {
        // Never expected (the gate reads a parsed document); a text whose version cannot be
        // read is held to the stricter rule.
        return true;
    }
}

/**
 * Apply `changes` to `text`, keeping every byte outside the changed nodes, and return a
 * text that parses to exactly `expected` (see the module comment). A document with a
 * prototype-polluting key is never spliced: in version 1 the Document fallback drops those
 * keys; in version 2 and newer the change is refused.
 *
 * @throws {WorksYamlNotWritableError} with `aliased_value` when a change's path passes a
 *   YAML alias, and with `not_spliceable` when only writing the document anew could make
 *   the change (in version 1, when the Document fallback cannot either); nothing is
 *   written. It names the change that failed, or the first one when the changes spliced
 *   but did not read back.
 */
export function patchWorksYamlText(
    text: string,
    changes: readonly WorksYamlChange[],
    expected: unknown,
    options: PatchWorksYamlOptions = {},
): string {
    const target = clean(expected);
    let original: Document.Parsed | null = null;
    try {
        original = parseStrict(text);
    } catch {
        // Not even readable: nothing can be spliced into it, and it is never written anew.
    }
    if (original !== null) {
        for (const change of changes) {
            assertNoAliasOnPath(original, change.path, change.value);
        }
    }
    let failed: WorksYamlChange | undefined = changes[0];
    try {
        if (original !== null && !hasDangerousKey(original)) {
            let next = text;
            for (const change of changes) {
                failed = change;
                next = setAt(next, change.path, change.value);
            }
            failed = changes[0];
            if (parsesTo(next, target)) {
                return next;
            }
        }
    } catch (error) {
        if (error instanceof WorksYamlNotWritableError) throw error;
        // Unsupported by the splicer: refused, or the Document fallback of version 1 below.
    }
    const refuse = (): never => {
        throw new WorksYamlNotWritableError(
            WORKS_YAML_NOT_SPLICEABLE,
            failed?.path ?? [],
            failed?.value,
        );
    };
    if (original === null || readsAsVersion2(original, options)) return refuse();
    try {
        const edited = editDocument(text, changes);
        if (parsesTo(edited, target)) {
            return edited;
        }
    } catch {
        // Not even a Document edit: refused below.
    }
    return refuse();
}
