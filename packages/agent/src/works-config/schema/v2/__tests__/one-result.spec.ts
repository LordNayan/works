/**
 * APW-18 T4 — spike 4: one result (plan §9, FR-10, ACC-18-02).
 *
 * The reader of version 2 gives, for every shared test document of the pinned rules
 * (`packages/contracts/vendor/primitives/spec/app-spec/vectors`), exactly the problems that the other form of the
 * rules recorded there, compared as data: code, rule, level, place, parameters and fix. The typed document is
 * compared with the recorded reading in the same way. Positions and sentences are added by this product and are
 * checked on their own.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { APP_SPEC_ISSUE_CODES, type AppSpecV2Issue } from '@ever-works/contracts';
import type { AppFacts } from '@ever-works/contracts/app-spec';

import {
    appSpecProblemsOf,
    validateAppSpecDocument,
    validateAppSpecObject,
} from '../../app-spec.validate';
import { validateWorksConfig } from '../../works-config.schema';
import { appSpecV2FactsOf, readAppSpecV2, readAppSpecV2Switch } from '../app-spec-v2.read';

const vectorsDir = join(
    __dirname,
    '..',
    '..',
    '..',
    '..',
    '..',
    '..',
    'contracts/vendor/primitives/spec/app-spec/vectors',
);

type Change = readonly [string, ...unknown[]];

interface Row {
    readonly note: string;
    readonly base: string;
    readonly change: readonly Change[];
    readonly facts?: Record<string, unknown>;
    readonly issues: readonly unknown[];
}

const vectors = JSON.parse(readFileSync(join(vectorsDir, 'documents.json'), 'utf8')) as {
    readonly documents: Record<string, unknown>;
    readonly rows: readonly Row[];
};
const readings = JSON.parse(readFileSync(join(vectorsDir, 'read.json'), 'utf8')) as readonly {
    readonly note: string;
    readonly document: unknown;
    readonly read: unknown;
}[];

/** Write a value at a JSON Pointer; without a value the field is removed (the rule of the shared vectors). */
function changed(document: unknown, [pointer, ...value]: Change): unknown {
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

/** The facts of a row: what the other form was told, as functions. */
function factsOf(facts: Record<string, unknown> = {}): AppFacts {
    const { described, licenses, patterns, secrets, ...rest } = facts as {
        described?: Record<string, string[]>;
        licenses?: Record<string, string>;
        patterns?: Record<string, string[]>;
        secrets?: string[];
    };
    return {
        ...(rest as AppFacts),
        ...(described && {
            hasDescription: (right: string, name: string) => !!described[right]?.includes(name),
        }),
        ...(licenses && { licenseClass: (spdx: string) => licenses[spdx] }),
        ...(patterns && {
            matchesPattern: (pattern: string, text: string) => patterns[pattern]?.includes(text),
        }),
        ...(secrets && { looksSecret: (text: string) => secrets.includes(text) }),
    };
}

/** The declared version, as the validator sends a file to the version 2 reader: a number above 1. */
function declaredVersionOf(document: unknown): number | null {
    const spec = (document as { spec?: { appSpecVersion?: unknown } } | null)?.spec;
    const version = typeof spec === 'object' && spec !== null ? spec.appSpecVersion : undefined;
    return typeof version === 'number' && Number.isFinite(version) && version > 1 ? version : null;
}

/** A problem as the shared rules give it: the data part of a version 2 issue. */
function asData(issue: AppSpecV2Issue): Record<string, unknown> {
    return {
        code: issue.code,
        ...(issue.rule === undefined ? {} : { rule: issue.rule }),
        level: issue.severity,
        path: issue.pointer,
        params: issue.params ?? {},
        ...(issue.fix === undefined ? {} : { fix: issue.fix }),
    };
}

/** Whether the JSON text of a document is the same document: a removed list item leaves a hole, which text cannot. */
function hasHole(value: unknown): boolean {
    if (Array.isArray(value)) {
        return value.some((item) => hasHole(item)) || Object.keys(value).length !== value.length;
    }
    return typeof value === 'object' && value !== null && Object.values(value).some(hasHole);
}

const cases = vectors.rows.flatMap((row, index) => {
    const document = row.change.reduce(changed, structuredClone(vectors.documents[row.base]));
    const declared = declaredVersionOf(document);
    return declared === null
        ? []
        : [{ name: `${String(index).padStart(3, '0')} ${row.note}`, row, document, declared }];
});

describe('spike 4 — the version 2 reader gives the recorded problems (FR-10, ACC-18-02)', () => {
    it('reads every shared document that declares a newer version', () => {
        // The rows of the four shared documents whose `appSpecVersion` is a number above 1. The count is
        // pinned on purpose: a new vendored copy of the shared vectors changes it, and whoever brings
        // that copy checks the new rows here (and the count below of documents without facts).
        expect(cases).toHaveLength(181);
    });

    it.each(cases.map((item) => [item.name, item]))('%s', (_name, item) => {
        const { reading } = readAppSpecV2({
            document: item.document as Record<string, unknown>,
            declaredVersion: item.declared,
            facts: factsOf(item.row.facts),
            positionOf: () => ({}),
        });
        expect(reading.issues.map(asData)).toEqual(item.row.issues);
    });
});

describe('the validator hands a newer file to the version 2 reader when the switch is on', () => {
    const plain = cases.filter((item) => item.row.facts === undefined && !hasHole(item.document));

    it('covers most documents through the text entry point', () => {
        expect(plain.length).toBeGreaterThan(100);
    });

    it.each(plain.map((item) => [item.name, item]))('%s', (_name, item) => {
        const text = JSON.stringify(item.document, null, 2);
        const result = validateAppSpecDocument(text, { appSpecV2: true });
        const reading = result.appSpecV2;
        expect(reading).toBeDefined();
        expect(reading?.issues.map(asData)).toEqual(item.row.issues);
        expect(result.appSpecVersion).toBe(item.declared);
        // Never the effective spec before the evaluation knows version 2 (T7).
        expect(result.spec).toBeNull();
        const errors = item.row.issues.filter(
            (issue) => (issue as { level: string }).level === 'error',
        );
        expect(result.errorCount).toBe(errors.length);
        expect(result.status).toBe(
            errors.length > 0
                ? 'invalid'
                : result.warningCount > 0
                  ? 'valid_with_warnings'
                  : 'valid',
        );
        // Every problem of a file has a line, a column, a readable place and a sentence.
        for (const issue of reading?.issues ?? []) {
            expect(issue.line).toBeGreaterThanOrEqual(1);
            expect(issue.column).toBeGreaterThanOrEqual(1);
            expect(issue.displayPath.length).toBeGreaterThan(0);
            expect(issue.message.length).toBeGreaterThan(0);
        }
        // The version 1 list holds exactly the problems whose code it knows.
        expect(
            result.issues.every((issue) => reading?.issues.some((v2) => v2.code === issue.code)),
        ).toBe(true);
    });

    it('gives the same reading for the object entry point, without positions', () => {
        const [first] = plain;
        const fromText = validateAppSpecDocument(JSON.stringify(first.document), {
            appSpecV2: true,
        });
        const fromObject = validateAppSpecObject(first.document, { appSpecV2: true });
        expect(fromObject.appSpecV2?.issues.map(asData)).toEqual(
            fromText.appSpecV2?.issues.map(asData),
        );
        expect(fromObject.appSpecV2?.issues.every((issue) => issue.line === undefined)).toBe(true);
        expect(fromObject.appSpecVersion).toBe(fromText.appSpecVersion);
    });
});

describe('the typed document of version 2 is the recorded reading (resolved values as data)', () => {
    const newer = readings.filter((item) => declaredVersionOf(item.document) !== null);

    it('has recorded readings of newer documents', () => {
        expect(newer.length).toBeGreaterThan(5);
    });

    it.each(newer.map((item) => [item.note, item]))('%s', (_note, item) => {
        const result = validateAppSpecObject(item.document, { appSpecV2: true });
        // The typed document exists only for a file without an error, as an effective spec does in version 1.
        expect(result.appSpecV2?.document ?? null).toEqual(
            result.errorCount === 0 ? item.read : null,
        );
    });
});

describe('the switch EVER_WORKS_APP_SPEC_V2_ENABLED (off by default)', () => {
    const text =
        'kind: app\nname: notes\nspec:\n  appSpecVersion: 2\n  runtime:\n    form: container\n';
    const saved = process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;
    afterEach(() => {
        if (saved === undefined) delete process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;
        else process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = saved;
    });

    it('is off when unset, and a version 2 file is read as today (newer_version_not_effective)', () => {
        delete process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;
        const result = validateAppSpecDocument(text);
        expect(result.appSpecV2).toBeUndefined();
        expect(result.appSpecVersion).toBeUndefined();
        expect(result.issues.map((issue) => issue.code)).toContain('newer_version_not_effective');
    });

    it.each(['true', 'TRUE', ' on ', '1', 'yes', 'enabled'])('is on for %p', (value) => {
        expect(readAppSpecV2Switch({ EVER_WORKS_APP_SPEC_V2_ENABLED: value })).toBe(true);
    });

    it.each(['', 'false', '0', 'off', 'flase', 'ture'])('is off for %p (fail closed)', (value) => {
        expect(readAppSpecV2Switch({ EVER_WORKS_APP_SPEC_V2_ENABLED: value })).toBe(false);
    });

    it('is read at the moment of each validation', () => {
        process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = 'true';
        expect(validateAppSpecDocument(text).appSpecVersion).toBe(2);
        process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = 'false';
        expect(validateAppSpecDocument(text).appSpecVersion).toBeUndefined();
    });

    it('never changes a version 1 file', () => {
        const v1 =
            'kind: app\nname: notes\nspec:\n  components:\n    - name: web\n      role: web\n      port: 3000\n';
        expect(validateAppSpecDocument(v1, { appSpecV2: true })).toEqual(
            validateAppSpecDocument(v1, { appSpecV2: false }),
        );
    });
});

describe('what the product tells the shared rules (facts)', () => {
    it('passes its secret scanner, its pattern engine and nothing it does not know', () => {
        const facts = appSpecV2FactsOf(null, 'data-repository');
        expect(facts.looksSecret?.('ghp_' + 'a'.repeat(36))).toBe(true);
        expect(facts.looksSecret?.('hello')).toBe(false);
        expect(facts.matchesPattern?.('[a-f0-9]{4}', 'beef')).toBe(true);
        expect(facts.matchesPattern?.('[a-f0-9]{4}', 'beef!')).toBe(false);
        expect(facts.matchesPattern?.('(a)\\1', 'aa')).toBeUndefined();
        expect(facts.requirePinnedImage).toBe(false);
        expect('repositoryIsPublic' in facts).toBe(false);
        expect('licenseClass' in facts).toBe(false);
    });

    it('maps the context of the version 1 rules', () => {
        const facts = appSpecV2FactsOf(
            {
                workRepositoryPublic: true,
                entryVerified: true,
                licenseClassFor: (spdx) => (spdx === 'MIT' ? 'green' : 'unknown'),
            },
            'blueprint',
        );
        expect(facts.repositoryIsPublic).toBe(true);
        expect(facts.requirePinnedImage).toBe(true);
        expect(facts.licenseClass?.('MIT')).toBe('green');
        expect(facts.licenseClass?.('Other')).toBeUndefined();
    });
});

describe('a caller that decides on problems sees every problem of a version 2 file', () => {
    const known: ReadonlySet<string> = new Set(APP_SPEC_ISSUE_CODES);
    // A file whose only errors carry codes of the shared rules that `APP_SPEC_ISSUE_CODES` does not have yet (T5).
    const item = cases.find(
        ({ row, document }) =>
            row.facts === undefined &&
            !hasHole(document) &&
            row.issues.some((issue) => (issue as { level: string }).level === 'error') &&
            row.issues.every((issue) => !known.has((issue as { code: string }).code)),
    );
    const saved = process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;
    afterEach(() => {
        if (saved === undefined) delete process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;
        else process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = saved;
    });

    it('has such a shared document', () => {
        expect(item).toBeDefined();
    });

    it('counts it invalid, and lists its problems in the reading', () => {
        const result = validateAppSpecObject(item?.document, { appSpecV2: true });
        expect(result.status).toBe('invalid');
        expect(result.issues).toEqual([]);
        expect(appSpecProblemsOf(result).map((issue) => issue.code)).toEqual(
            item?.row.issues.map((issue) => (issue as { code: string }).code),
        );
    });

    it('is refused by the check of the whole works.yml', () => {
        process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = 'true';
        const document = { version: 2, kind: 'app', ...(item?.document as object) };
        const result = validateWorksConfig(document);
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.data).toBeUndefined();
    });

    it('gives the version 1 list for a version 1 file', () => {
        const result = validateAppSpecDocument('spec:\n  components: 3\n');
        expect(appSpecProblemsOf(result)).toBe(result.issues);
    });
});
