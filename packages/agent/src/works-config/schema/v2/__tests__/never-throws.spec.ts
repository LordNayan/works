/**
 * FR-8 — the file of a user never takes the version 2 reader down, even when the shared rules throw while
 * checking it or while reading its typed document. Never expected (they are pure and total), so the shared
 * functions are made to throw here.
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

import { appSpecV2FactsOf, readAppSpecV2 } from '../app-spec-v2.read';

const document = {
    kind: 'app',
    name: 'notes',
    spec: { appSpecVersion: 2, runtime: { form: 'container' } },
};

function read() {
    return readAppSpecV2({
        document,
        declaredVersion: 2,
        facts: appSpecV2FactsOf(null, 'data-repository'),
        positionOf: () => ({}),
    });
}

function fail(): never {
    throw new Error('the shared rules failed');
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
