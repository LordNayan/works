/**
 * FR-8 — the file of a user never takes the version 2 reader down, even when the shared rules throw while
 * checking it or while reading its typed document. Never expected (they are pure and total), so the shared
 * functions are made to throw here.
 *
 * A file the shared rules could not check fails closed (APW-18 T5): one error `spec_not_checked` at the root of
 * the file, so it is never `valid` and the works.yml check refuses it.
 */

jest.mock('@ever-works/contracts/app-spec', () => {
    const actual = jest.requireActual('@ever-works/contracts/app-spec');
    return {
        ...actual,
        checkDocument: jest.fn(actual.checkDocument),
        readDocument: jest.fn(actual.readDocument),
    };
});

import { checkDocument, readDocument } from '@ever-works/contracts/app-spec';

import { validateAppSpecObject } from '../../app-spec.validate';
import { validateWorksConfig } from '../../works-config.schema';
import { appSpecV2FactsOf, readAppSpecV2 } from '../app-spec-v2.read';

const document = {
    kind: 'app',
    name: 'notes',
    spec: { appSpecVersion: 2, runtime: { form: 'container' } },
};

/** The text of the thrown error: no sentence, place or parameter may carry it. */
const THROWN = 'the shared rules failed: thrown-text-marker';

function read() {
    return readAppSpecV2({
        document,
        declaredVersion: 2,
        facts: appSpecV2FactsOf(null, 'data-repository'),
        positionOf: () => ({}),
    });
}

function fail(): never {
    throw new Error(THROWN);
}

describe('the version 2 reader never throws (FR-8)', () => {
    afterEach(() => {
        jest.mocked(checkDocument).mockReset();
        jest.mocked(readDocument).mockReset();
        const actual = jest.requireActual('@ever-works/contracts/app-spec');
        jest.mocked(checkDocument).mockImplementation(actual.checkDocument);
        jest.mocked(readDocument).mockImplementation(actual.readDocument);
    });

    it('reads the file when nothing throws', () => {
        const { reading, errorCount } = read();
        expect(errorCount).toBe(0);
        expect(reading.document).not.toBeNull();
    });

    it('gives no typed document of a file it could not check, and does not read one', () => {
        jest.mocked(checkDocument).mockImplementation(fail);
        jest.mocked(readDocument).mockImplementation(fail);
        expect(() => read()).not.toThrow();
        expect(read().reading.document).toBeNull();
        expect(readDocument).not.toHaveBeenCalled();
    });

    it('gives no typed document when reading it throws', () => {
        jest.mocked(readDocument).mockImplementation(fail);
        expect(() => read()).not.toThrow();
        const { reading, errorCount } = read();
        expect(errorCount).toBe(0);
        expect(reading.document).toBeNull();
    });
});

describe('a file the shared rules could not check fails closed (APW-18 T5)', () => {
    const saved = process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;

    beforeEach(() => {
        jest.mocked(checkDocument).mockImplementation(fail);
    });

    afterEach(() => {
        jest.mocked(checkDocument).mockReset();
        jest.mocked(checkDocument).mockImplementation(
            jest.requireActual('@ever-works/contracts/app-spec').checkDocument,
        );
        if (saved === undefined) delete process.env.EVER_WORKS_APP_SPEC_V2_ENABLED;
        else process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = saved;
    });

    it('gives the reading one error, spec_not_checked at the root of the file, and no typed document', () => {
        const { reading, errorCount, warningCount, truncated } = read();
        expect(errorCount).toBe(1);
        expect(warningCount).toBe(0);
        expect(truncated).toBe(false);
        expect(reading.document).toBeNull();
        expect(reading.issues).toEqual([
            {
                code: 'spec_not_checked',
                severity: 'error',
                path: '',
                pointer: '',
                displayPath: 'works.yml',
                message: 'The spec could not be checked, so it does not come into force.',
                hint: 'Nothing in the file is known to be wrong: the check itself failed. Try again later.',
            },
        ]);
    });

    it('never quotes what failed', () => {
        expect(JSON.stringify(read())).not.toContain('thrown-text-marker');
        expect(JSON.stringify(read())).not.toContain('rules failed');
    });

    it('keeps the problems of the file found before the shared rules, and adds the one error', () => {
        const { reading, errorCount } = readAppSpecV2({
            document,
            declaredVersion: 2,
            facts: appSpecV2FactsOf(null, 'data-repository'),
            positionOf: () => ({}),
            fileProblems: [{ code: 'duplicate_key', pointer: '/spec', message: 'Duplicate key.' }],
        });
        expect(reading.issues.map((issue) => issue.code)).toEqual([
            'duplicate_key',
            'spec_not_checked',
        ]);
        expect(errorCount).toBe(2);
    });

    it('is invalid, with one error and no spec', () => {
        const result = validateAppSpecObject(document, { appSpecV2: true });
        expect(result.status).toBe('invalid');
        expect(result.errorCount).toBe(1);
        expect(result.issues.map((issue) => [issue.code, issue.severity, issue.pointer])).toEqual([
            ['spec_not_checked', 'error', ''],
        ]);
        expect(result.spec).toBeNull();
        expect(result.appSpecV2?.document).toBeNull();
    });

    it('is refused by the works.yml check, which accepts the same file once it is checked', () => {
        process.env.EVER_WORKS_APP_SPEC_V2_ENABLED = 'true';
        const refused = validateWorksConfig({ version: 2, ...document });
        expect(refused.errors.length).toBeGreaterThan(0);
        expect(refused.data).toBeUndefined();
        expect(refused.errors.join('\n')).not.toContain('thrown-text-marker');

        jest.mocked(checkDocument).mockImplementation(
            jest.requireActual('@ever-works/contracts/app-spec').checkDocument,
        );
        const accepted = validateWorksConfig({ version: 2, ...document });
        expect(accepted.errors).toEqual([]);
        expect(accepted.data).toBeDefined();
    });
});
