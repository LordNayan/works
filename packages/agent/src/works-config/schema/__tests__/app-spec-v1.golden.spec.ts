/**
 * Golden record of the App spec reader (APW-18 T2, ACC-18-01).
 *
 * For every App spec document of today the record holds what the reader answers: status, counts, every problem with its
 * place and sentence, whether the rules ran, which were suppressed, and the hash of the effective spec (the input of the
 * build and the deploy; the spec itself for the example Blueprints). Any change of the reader that changes one of
 * these answers fails here, so version 2 can be added beside version 1 without changing what version 1 means.
 *
 * Documents:
 * - the `.works/works.yml` of every example Blueprint in `docs/specs/features/app-works/APW-13-golden-paths/blueprints`,
 *   in the modes `data-repository` and `blueprint`;
 * - every document of the shared test documents of `@ever-co/app-spec` (the pinned copy in
 *   `packages/contracts/vendor/primitives`), as the JSON text of the document, in the mode `data-repository`. These
 *   include documents that declare a newer version than 1, so a change for them shows here too.
 *
 * The record is written once, on the unchanged reader, with `APP_SPEC_GOLDEN=write`. A pull request that changes
 * product code must not rewrite it, except for a difference that its task names.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { hashAppSpec } from '../../../app-spec/app-spec-hash';
import { validateAppSpecDocument, type AppSpecValidationResult } from '../app-spec.validate';

const repoRoot = join(__dirname, '..', '..', '..', '..', '..', '..');
const blueprintsDir = join(
    repoRoot,
    'docs/specs/features/app-works/APW-13-golden-paths/blueprints',
);
const vectorsFile = join(
    repoRoot,
    'packages/contracts/vendor/primitives/spec/app-spec/vectors/documents.json',
);
const goldenFile = join(__dirname, 'golden', 'app-spec-v1.golden.json');

interface VectorRow {
    readonly note: string;
    readonly base: string;
    readonly change: readonly (readonly [string, ...unknown[]])[];
}

/** Write a value at a JSON Pointer; without a value the field is removed (the rule of the shared vectors). */
function changed(document: unknown, [pointer, ...value]: readonly [string, ...unknown[]]): unknown {
    if (pointer === '') return value[0];
    const steps = pointer
        .slice(1)
        .split('/')
        .map((step) => step.replace(/~1/g, '/').replace(/~0/g, '~'));
    const last = steps.pop() as string;
    const place = steps.reduce<Record<string, unknown>>(
        (block, step) => block[step] as Record<string, unknown>,
        document as Record<string, unknown>,
    );
    if (value.length === 0) delete place[last];
    else
        Object.defineProperty(place, last, {
            value: value[0],
            enumerable: true,
            configurable: true,
            writable: true,
        });
    return document;
}

/** One case of the record: a name, the text the reader gets, and the mode. */
interface GoldenCase {
    readonly name: string;
    readonly text: string;
    readonly mode: 'data-repository' | 'blueprint';
    /** Keep the whole effective spec in the record, not only its hash. */
    readonly withSpec: boolean;
}

function cases(): GoldenCase[] {
    const found: GoldenCase[] = [];
    for (const name of readdirSync(blueprintsDir).sort()) {
        const file = join(blueprintsDir, name, '.works', 'works.yml');
        if (!existsSync(file)) continue;
        const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
        for (const mode of ['data-repository', 'blueprint'] as const) {
            found.push({ name: `blueprint ${name} (${mode})`, text, mode, withSpec: true });
        }
    }
    const vectors = JSON.parse(readFileSync(vectorsFile, 'utf8')) as {
        readonly documents: Record<string, unknown>;
        readonly rows: readonly VectorRow[];
    };
    vectors.rows.forEach((row, index) => {
        const document = row.change.reduce(changed, structuredClone(vectors.documents[row.base]));
        found.push({
            name: `vector ${String(index).padStart(3, '0')} ${row.note}`,
            text: JSON.stringify(document ?? null, null, 2),
            mode: 'data-repository',
            withSpec: false,
        });
    });
    return found;
}

/** What the record keeps of one answer. */
function recordOf(result: AppSpecValidationResult, withSpec: boolean): Record<string, unknown> {
    return {
        status: result.status,
        errorCount: result.errorCount,
        warningCount: result.warningCount,
        truncated: result.truncated,
        rulesRan: result.rulesRan,
        suppressedRules: result.suppressedRules,
        specHash: hashAppSpec(result.spec),
        ...(withSpec ? { spec: result.spec } : {}),
        issues: result.issues,
    };
}

function answers(): Record<string, unknown> {
    const record: Record<string, unknown> = {};
    for (const item of cases()) {
        if (item.name in record) throw new Error(`two cases are named "${item.name}"`);
        record[item.name] = recordOf(
            validateAppSpecDocument(item.text, { mode: item.mode }),
            item.withSpec,
        );
    }
    return record;
}

describe('golden record of the App spec reader (APW-18 T2)', () => {
    const now = answers();

    if (process.env.APP_SPEC_GOLDEN === 'write') {
        // Rewriting the record is a deliberate local step; in CI it would hide every difference.
        if (process.env.CI) {
            throw new Error('APP_SPEC_GOLDEN=write rewrites the golden record; never in CI.');
        }
        // One line per case, so that a difference shows as the line of its case.
        const lines = Object.entries(now).map(
            ([name, answer]) => `${JSON.stringify(name)}: ${JSON.stringify(answer)}`,
        );
        writeFileSync(goldenFile, `{\n${lines.join(',\n')}\n}\n`);
    }
    const golden = JSON.parse(readFileSync(goldenFile, 'utf8')) as Record<string, unknown>;

    it('has the same cases as the record', () => {
        const names = Object.keys(golden);
        expect(Object.keys(now)).toEqual(names);
        // The five example Blueprints in two modes, and every row of the pinned shared documents.
        expect(names.filter((name) => name.startsWith('blueprint '))).toHaveLength(10);
        expect(names.filter((name) => name.startsWith('vector '))).toHaveLength(431);
    });

    it.each(Object.keys(golden).map((name) => [name]))('%s', (name) => {
        expect(JSON.parse(JSON.stringify(now[name] ?? null))).toEqual(golden[name]);
    });

    it('gives the same answer twice', () => {
        expect(JSON.stringify(answers())).toBe(JSON.stringify(now));
    });
});
