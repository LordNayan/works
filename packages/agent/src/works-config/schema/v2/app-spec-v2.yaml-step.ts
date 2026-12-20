/**
 * The YAML step of a file of App spec **version 2 and newer**: S1 §1, decided by the lead on 2026-12-20 from
 * spike 4.
 *
 * A version 1 file keeps today's reading in every point (`duplicate_key` not fatal, `%YAML 1.1` honoured, depth
 * counted from the root with its limit of 12, tags read). The validator sends a file here only when today's reading
 * finds it is of version 2 or newer and the switch `EVER_WORKS_APP_SPEC_V2_ENABLED` is on; it hands over the document
 * that today's reading composed (YAML 1.2, core schema), so this step only adds the refusals.
 *
 * The text is read as YAML 1.2 with the core schema only (`-0` is 0, `<<` is a plain key), and the whole file is
 * refused for:
 *
 * - `yaml_syntax`: a directive other than `%YAML 1.2`, any tag, more than one document, a carriage return alone as a
 *   line end, an escape that is not a whole character (a lone surrogate; a pair of surrogates is one character);
 * - `invalid_type`: a key that is not text, at the path of the block that holds it;
 * - `out_of_range`: a number that is not finite, or a whole number beyond ±9,007,199,254,740,991 in any form (`1e20`
 *   too), at its path; and a document of more than 128 levels from its root, at the first such place;
 * - `duplicate_key`: a key that is there twice, at the path of the block that holds it;
 * - `yaml_alias_limit`: more than 100 alias nodes in the text, or more than 10,000 nodes made by them (each alias
 *   counts every node of the value it stands for, keys included), at the alias that passes the limit.
 *
 * Of several refusals, the first in the order of the text counts. Depth 12 from `spec` is the shared rules' job, not
 * this step's. Pure and without I/O; never throws.
 */
import { APP_SPEC_YAML_MAX_ALIASES } from '@ever-works/contracts';
import { isAlias, isMap, isScalar, isSeq, Parser, type Document, type Pair } from 'yaml';

import type { AppSpecIssueParams } from '../app-spec.issues';

/** S1 §1: the nodes that the aliases of one file may make, at most. */
export const APP_SPEC_V2_YAML_MAX_ALIAS_NODES = 10_000;

/** S1 §1: the levels a file may have from its root (the root is level 1, a text adds none), at most. */
export const APP_SPEC_V2_YAML_MAX_DEPTH = 128;

/** The codes this step refuses a file with: all of them are codes of today. */
export type AppSpecV2YamlCode =
    'yaml_syntax' | 'invalid_type' | 'out_of_range' | 'duplicate_key' | 'yaml_alias_limit';

/** One refusal of the whole file. */
export interface AppSpecV2YamlRefusal {
    readonly code: AppSpecV2YamlCode;
    /** The place, spelled as the validator's pointers are; `''` (the file) for `yaml_syntax`. */
    readonly pointer: string;
    /** Where it is in the text: of several refusals the first in the order of the text counts. */
    readonly offset: number;
    readonly params?: AppSpecIssueParams;
}

const DIRECTIVE_YAML_1_2 = /^%YAML[ \t]+1\.2$/;
const LONE_CARRIAGE_RETURN = /\r(?!\n)/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function rangeStart(node: unknown): number {
    const range = (node as { range?: readonly number[] } | null)?.range;
    return Array.isArray(range) && typeof range[0] === 'number' ? range[0] : 0;
}

function hasTag(node: unknown): boolean {
    const tag = (node as { tag?: unknown } | null)?.tag;
    return typeof tag === 'string' && tag.length > 0;
}

function lastSegment(pointer: string): string {
    const segments = pointer.split('/').filter((segment) => segment.length > 0);
    return segments.length === 0 ? '' : segments[segments.length - 1];
}

/** The node an alias stands for (`undefined` when its anchor is not there), or the node itself. */
function targetOf(document: Document, node: unknown): unknown {
    return isAlias(node) ? node.resolve(document) : node;
}

/** The text of a key, or `null` when the key is not text; an alias counts as the key it stands for. */
function keyTextOf(document: Document, key: unknown): string | null {
    const node = targetOf(document, key);
    return isScalar(node) && typeof node.value === 'string' ? node.value : null;
}

function syntax(offset: number, reason: string): AppSpecV2YamlRefusal {
    return { code: 'yaml_syntax', pointer: '', offset, params: { reason } };
}

/** A directive other than `%YAML 1.2` (`%YAML 1.1`, `%TAG`, any reserved one). */
function directiveRefusal(text: string): AppSpecV2YamlRefusal | null {
    try {
        for (const token of new Parser().parse(text)) {
            if (token.type === 'directive' && !DIRECTIVE_YAML_1_2.test(token.source.trim())) {
                return syntax(token.offset, 'DIRECTIVE');
            }
        }
    } catch {
        // Today's reading composed this text already; a lexer that fails here has nothing more to find.
    }
    return null;
}

function carriageReturnRefusal(text: string): AppSpecV2YamlRefusal | null {
    const at = text.search(LONE_CARRIAGE_RETURN);
    return at === -1 ? null : syntax(at, 'LONE_CARRIAGE_RETURN');
}

/** One alias node of the text, where it stands. */
interface AliasPlace {
    readonly node: unknown;
    readonly pointer: string;
}

/** A step of the walk: a node with its pointer, or the key of a pair of a block. */
type Step =
    | { readonly kind: 'node'; readonly node: unknown; readonly pointer: string }
    | {
          readonly kind: 'key';
          readonly pair: Pair<unknown, unknown>;
          readonly pointer: string;
          readonly seen: Set<string>;
      };

function scalarRefusal(node: unknown, pointer: string): AppSpecV2YamlRefusal | null {
    if (!isScalar(node)) return null;
    const value = node.value;
    if (typeof value === 'string' && LONE_SURROGATE.test(value)) {
        return syntax(rangeStart(node), 'LONE_SURROGATE');
    }
    if (
        typeof value === 'number' &&
        (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
    ) {
        const key = lastSegment(pointer);
        return {
            code: 'out_of_range',
            pointer,
            offset: rangeStart(node),
            ...(key.length === 0 ? {} : { params: { key } }),
        };
    }
    return null;
}

function keyRefusal(
    document: Document,
    step: Extract<Step, { kind: 'key' }>,
): { refusal: AppSpecV2YamlRefusal } | { text: string } {
    const key = step.pair.key;
    const at = key === null || key === undefined ? rangeStart(step.pair.value) : rangeStart(key);
    if (!isAlias(key) && hasTag(key)) return { refusal: syntax(at, 'TAG') };
    const text = keyTextOf(document, key);
    if (text === null) {
        return {
            refusal: {
                code: 'invalid_type',
                pointer: step.pointer,
                offset: at,
                params: { expected: 'string' },
            },
        };
    }
    if (LONE_SURROGATE.test(text)) return { refusal: syntax(at, 'LONE_SURROGATE') };
    if (step.seen.has(text)) {
        return {
            refusal: {
                code: 'duplicate_key',
                pointer: step.pointer,
                offset: at,
                params: { key: text },
            },
        };
    }
    step.seen.add(text);
    return { text };
}

/**
 * Tags, lone surrogates, keys, duplicate keys and numbers, walked in the order of the text (a key before its value,
 * a value before the next key), without expanding an alias: the first refusal met is the first of the text. Also
 * answers every alias node, in the same order.
 */
function walkText(document: Document): {
    readonly refusal: AppSpecV2YamlRefusal | null;
    readonly aliases: readonly AliasPlace[];
} {
    const aliases: AliasPlace[] = [];
    const stack: Step[] = [{ kind: 'node', node: document.contents, pointer: '' }];
    while (stack.length > 0) {
        const step = stack.pop() as Step;
        if (step.kind === 'key') {
            if (isAlias(step.pair.key))
                aliases.push({ node: step.pair.key, pointer: step.pointer });
            const key = keyRefusal(document, step);
            if ('refusal' in key) return { refusal: key.refusal, aliases };
            stack.push({
                kind: 'node',
                node: step.pair.value,
                pointer: `${step.pointer}/${key.text}`,
            });
            continue;
        }
        const { node, pointer } = step;
        if (node === null || node === undefined) continue;
        if (isAlias(node)) {
            aliases.push({ node, pointer });
            continue;
        }
        if (hasTag(node)) return { refusal: syntax(rangeStart(node), 'TAG'), aliases };
        if (isScalar(node)) {
            const refusal = scalarRefusal(node, pointer);
            if (refusal !== null) return { refusal, aliases };
            continue;
        }
        if (isSeq(node)) {
            for (let index = node.items.length - 1; index >= 0; index -= 1) {
                stack.push({
                    kind: 'node',
                    node: node.items[index],
                    pointer: `${pointer}/${index}`,
                });
            }
            continue;
        }
        if (isMap(node)) {
            const seen = new Set<string>();
            // Pushed last to first: the key of a pair is taken, then its value is pushed and walked whole before the
            // key of the next pair.
            for (let index = node.items.length - 1; index >= 0; index -= 1) {
                stack.push({
                    kind: 'key',
                    pair: node.items[index] as Pair<unknown, unknown>,
                    pointer,
                    seen,
                });
            }
        }
    }
    return { refusal: null, aliases };
}

/** The children of a node in the value it makes: an alias stands for its anchor's node. */
function childrenOf(document: Document, node: unknown, withKeys: boolean): unknown[] {
    if (isAlias(node)) {
        const target = node.resolve(document);
        return target === undefined ? [] : [target];
    }
    if (isSeq(node)) return [...node.items];
    if (isMap(node)) {
        return node.items.flatMap((pair) => (withKeys ? [pair.key, pair.value] : [pair.value]));
    }
    return [];
}

/**
 * A measure of every node of the value a node makes, aliases expanded, computed once per node (no recursion, so a
 * deep file cannot exhaust the stack). A node met again while it is being measured (an alias into its own anchor,
 * which today's reading refuses first) measures `Infinity`.
 */
function measure(
    document: Document,
    root: unknown,
    withKeys: boolean,
    combine: (node: unknown, children: readonly number[]) => number,
    memo: Map<unknown, number>,
): number {
    if (root === null || root === undefined) return 0;
    const open = new Set<unknown>();
    const stack: { node: unknown; entered: boolean }[] = [{ node: root, entered: false }];
    while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (memo.has(top.node)) {
            stack.pop();
            continue;
        }
        const children = childrenOf(document, top.node, withKeys).filter(
            (child) => child !== null && child !== undefined,
        );
        if (!top.entered) {
            top.entered = true;
            open.add(top.node);
            for (const child of children) {
                if (open.has(child)) {
                    memo.set(top.node, Infinity);
                    break;
                }
                if (!memo.has(child)) stack.push({ node: child, entered: false });
            }
            continue;
        }
        stack.pop();
        open.delete(top.node);
        if (!memo.has(top.node)) {
            memo.set(
                top.node,
                combine(
                    top.node,
                    children.map((child) => memo.get(child) ?? 0),
                ),
            );
        }
    }
    return memo.get(root) ?? 0;
}

/** Every node of the value a node makes (keys included); an alias is the value it stands for. */
function nodeCount(document: Document, node: unknown, memo: Map<unknown, number>): number {
    return measure(
        document,
        node,
        true,
        (current, children) =>
            (isAlias(current) ? 0 : 1) + children.reduce((sum, child) => sum + child, 0),
        memo,
    );
}

/** The levels of the value a node makes: a block or list is one, a text none; an alias is the value it stands for. */
function levelCount(document: Document, node: unknown, memo: Map<unknown, number>): number {
    return measure(
        document,
        node,
        false,
        // `reduce`, not `Math.max(...children)`: a list of a file may hold more items than a call takes arguments.
        (current, children) =>
            (isSeq(current) || isMap(current) ? 1 : 0) +
            children.reduce((deepest, child) => Math.max(deepest, child), 0),
        memo,
    );
}

/** More than 100 alias nodes, or more than 10,000 nodes made by them: at the alias that passes the limit. */
function aliasRefusal(
    document: Document,
    aliases: readonly AliasPlace[],
): AppSpecV2YamlRefusal | null {
    const memo = new Map<unknown, number>();
    let made = 0;
    for (const [index, alias] of aliases.entries()) {
        if (index + 1 > APP_SPEC_YAML_MAX_ALIASES) {
            return {
                code: 'yaml_alias_limit',
                pointer: alias.pointer,
                offset: rangeStart(alias.node),
                params: { max: APP_SPEC_YAML_MAX_ALIASES },
            };
        }
        made += nodeCount(document, alias.node, memo);
        if (made > APP_SPEC_V2_YAML_MAX_ALIAS_NODES) {
            return {
                code: 'yaml_alias_limit',
                pointer: alias.pointer,
                offset: rangeStart(alias.node),
                params: { max: APP_SPEC_YAML_MAX_ALIASES, limit: APP_SPEC_V2_YAML_MAX_ALIAS_NODES },
            };
        }
    }
    return null;
}

/**
 * More than 128 levels from the root: at the first place in the order of the text that is one level too deep. A place
 * inside the value an alias stands for is found at that alias in the text.
 */
function depthRefusal(document: Document): AppSpecV2YamlRefusal | null {
    const memo = new Map<unknown, number>();
    const depth = levelCount(document, document.contents, memo);
    if (depth <= APP_SPEC_V2_YAML_MAX_DEPTH) return null;
    let node: unknown = document.contents;
    let pointer = '';
    let level = 1;
    let offset: number | null = null;
    // Down the first child, in the order of the text, whose value still reaches below the limit.
    while (level <= APP_SPEC_V2_YAML_MAX_DEPTH) {
        if (isAlias(node)) {
            offset ??= rangeStart(node);
            node = node.resolve(document);
            continue;
        }
        const entries: { child: unknown; segment: string }[] = isSeq(node)
            ? node.items.map((child, index) => ({ child, segment: String(index) }))
            : isMap(node)
              ? node.items.map((pair) => ({
                    child: pair.value,
                    segment: keyTextOf(document, pair.key) ?? '',
                }))
              : [];
        const next = entries.find(
            ({ child }) => level + levelCount(document, child, memo) > APP_SPEC_V2_YAML_MAX_DEPTH,
        );
        if (next === undefined) break;
        node = next.child;
        pointer = `${pointer}/${next.segment}`;
        level += 1;
    }
    while (isAlias(node)) {
        offset ??= rangeStart(node);
        node = node.resolve(document);
    }
    return {
        code: 'out_of_range',
        pointer,
        offset: offset ?? rangeStart(node),
        params: { limit: APP_SPEC_V2_YAML_MAX_DEPTH, depth },
    };
}

/**
 * The refusal of a version 2 file by the YAML step, or `null` when the file passes it. `document` is the document
 * today's reading composed from `text` (YAML 1.2, core schema, no syntax error); the first refusal in the order of the
 * text counts.
 */
export function appSpecV2YamlRefusalOf(
    text: string,
    document: Document,
): AppSpecV2YamlRefusal | null {
    try {
        const walked = walkText(document);
        const found = [
            directiveRefusal(text),
            carriageReturnRefusal(text),
            walked.refusal,
            aliasRefusal(document, walked.aliases),
            depthRefusal(document),
        ].filter((refusal): refusal is AppSpecV2YamlRefusal => refusal !== null);
        return found.reduce<AppSpecV2YamlRefusal | null>(
            (first, refusal) => (first === null || refusal.offset < first.offset ? refusal : first),
            null,
        );
    } catch {
        // FR-8: never expected (every walk above is total), and a file nobody could check is never read.
        return syntax(0, 'UNREADABLE');
    }
}

/**
 * The value of a version 2 file that passed the YAML step: aliases expanded (the step bounded them), and `-0` read as
 * 0 (S1 §1).
 */
export function appSpecV2YamlValueOf(document: Document): unknown {
    const value = document.toJS({ maxAliasCount: -1 });
    const done = new Set<object>();
    const stack: unknown[] = [value];
    while (stack.length > 0) {
        const node = stack.pop();
        if (node === null || typeof node !== 'object' || done.has(node)) continue;
        done.add(node);
        const record = node as Record<string, unknown>;
        for (const key of Object.keys(record)) {
            const item = record[key];
            if (typeof item === 'number' && Object.is(item, -0)) record[key] = 0;
            else stack.push(item);
        }
    }
    return typeof value === 'number' && Object.is(value, -0) ? 0 : value;
}

/**
 * `spec.appSpecVersion` as today's reading gives it, read from the composed document without expanding anything: for
 * a file that today's reading cannot turn into a value because of its alias limit (99 alias nodes), which is lower
 * than the one of version 2 (100 alias nodes and 10,000 nodes made). The last of two equal keys counts, as in a value.
 */
export function appSpecVersionInDocument(document: Document): unknown {
    const lastValue = (node: unknown, key: string): unknown => {
        const block = targetOf(document, node);
        if (!isMap(block)) return undefined;
        let found: unknown;
        for (const pair of block.items) {
            if (isScalar(pair.key) && pair.key.value === key) found = pair.value;
        }
        return targetOf(document, found);
    };
    const version = lastValue(lastValue(document.contents, 'spec'), 'appSpecVersion');
    return isScalar(version) ? version.value : undefined;
}
