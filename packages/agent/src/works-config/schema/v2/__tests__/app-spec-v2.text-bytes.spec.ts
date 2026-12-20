/**
 * A file's bytes made into text (`app-spec-v2.text-bytes.ts`), and the validator's bytes entry,
 * `validateAppSpecBytes` (APW-18; S1 §1: a document is UTF-8).
 */
import { APP_SPEC_FILE_MAX_BYTES } from '@ever-works/contracts';

import {
    appSpecProblemsOf,
    validateAppSpecBytes,
    validateAppSpecDocument,
} from '../../app-spec.validate';
import {
    APP_SPEC_TEXT_NOT_UTF8,
    appSpecTextOfBytes,
    utf8ValidUpTo,
} from '../app-spec-v2.text-bytes';

/** Whether a result refuses the file at a byte that is not UTF-8 (only `validateAppSpecBytes` gives one). */
const refusedAsNotUtf8 = (result: ReturnType<typeof validateAppSpecBytes>): boolean =>
    appSpecProblemsOf(result).some(
        (issue) =>
            issue.code === 'yaml_syntax' && issue.params?.['reason'] === APP_SPEC_TEXT_NOT_UTF8,
    );

const bytesOf = (...parts: readonly (string | readonly number[])[]): Uint8Array =>
    new Uint8Array(
        Buffer.concat(
            parts.map((part) =>
                typeof part === 'string' ? Buffer.from(part, 'utf8') : Buffer.from(part),
            ),
        ),
    );

/** A container App of version 2 that the shared rules accept: six lines. */
const VERSION_2 =
    'version: 2\nkind: app\nname: notes\nspec:\n    appSpecVersion: 2\n    runtime: { form: container }\n';
/** A comment line whose `é` is one Latin-1 byte, 0xE9: not UTF-8, at the line's sixth column. */
const LATIN1_COMMENT = [0x23, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a];
/** A version 1 document. */
const VERSION_1 = 'version: 2\nkind: app\nname: notes\nspec:\n    custom: true\n';

describe('appSpecTextOfBytes', () => {
    it('reads a UTF-8 file as its text, with nothing to report', () => {
        const text = 'name: héllo ✓ 😀\n';
        const read = appSpecTextOfBytes(bytesOf(text));
        expect(read).toEqual({ text, bytes: Buffer.byteLength(text, 'utf8'), notUtf8: null });
    });

    it('keeps a byte order mark, as the replacing decoder does', () => {
        const read = appSpecTextOfBytes(bytesOf([0xef, 0xbb, 0xbf], 'a: 1\n'));
        expect(read.text).toBe('\uFEFFa: 1\n');
        expect(read.notUtf8).toBeNull();
    });

    it.each([
        ['a byte that never starts a character', [0x61, 0xff, 0x62], 1],
        ['a continuation byte alone', [0x61, 0x62, 0x80], 2],
        ['a lead byte whose next byte does not continue it', [0x61, 0x62, 0xe2, 0x82, 0x41], 2],
        ['an overlong form of two bytes', [0xc0, 0xaf], 0],
        ['an overlong form of three bytes', [0x61, 0xe0, 0x80, 0x80], 1],
        ['a surrogate written as UTF-8', [0x61, 0xed, 0xa0, 0x80], 1],
        ['a character above U+10FFFF', [0xf4, 0x90, 0x80, 0x80], 0],
        ['a lead byte of five bytes', [0x61, 0xf8, 0x88, 0x80, 0x80, 0x80], 1],
        ['a character cut off at the end', [0x61, 0xf0, 0x9f, 0x98], 1],
    ])('finds %s at the byte its sequence starts', (_name, bytes, byte) => {
        const read = appSpecTextOfBytes(Uint8Array.from(bytes));
        expect(read.notUtf8?.byte).toBe(byte);
        expect(read.text).toBe(Buffer.from(bytes).toString('utf8'));
        expect(read.text.charAt(read.notUtf8?.offset ?? -1)).toBe('\uFFFD');
    });

    it('gives the place in the text in UTF-16 units, as the YAML library counts', () => {
        const read = appSpecTextOfBytes(bytesOf('😀é', [0xff]));
        expect(read.notUtf8).toEqual({ byte: 6, offset: 3 });
    });

    it('measures the file in its own bytes, not in the text the replacing decoder makes', () => {
        const read = appSpecTextOfBytes(Uint8Array.from([0xff, 0xff, 0xff]));
        expect(read.bytes).toBe(3);
        expect(Buffer.byteLength(read.text, 'utf8')).toBe(9);
    });

    it('agrees with the fatal decoder on every short sequence it is given', () => {
        const fatal = new TextDecoder('utf-8', { fatal: true });
        const pool = [
            0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xe1,
            0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf4, 0xf5, 0xff,
        ];
        let seed = 7;
        const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
        for (let round = 0; round < 4000; round += 1) {
            const bytes = Uint8Array.from({ length: next() % 7 }, () => pool[next() % pool.length]);
            const at = utf8ValidUpTo(bytes);
            let whole = true;
            try {
                fatal.decode(bytes);
            } catch {
                whole = false;
            }
            expect(at === bytes.length).toBe(whole);
            // The bytes before the place are UTF-8; one byte more is not.
            expect(() => fatal.decode(bytes.subarray(0, at))).not.toThrow();
            if (!whole) {
                expect(appSpecTextOfBytes(bytes).notUtf8?.byte).toBe(at);
                expect(appSpecTextOfBytes(bytes).text).toBe(Buffer.from(bytes).toString('utf8'));
            }
        }
    });
});

describe('validateAppSpecBytes', () => {
    const on = { mode: 'data-repository', appSpecV2: true } as const;

    it('refuses a version 2 file whole at its first byte that is not UTF-8 (the switch on)', () => {
        const result = validateAppSpecBytes(bytesOf(VERSION_2, LATIN1_COMMENT), on);

        expect(result.appSpecVersion).toBe(2);
        expect(result.errorCount).toBe(1);
        expect(refusedAsNotUtf8(result)).toBe(true);
        // As every refusal of the YAML step: at the path `''`, the place's line and column in its parameters.
        expect(appSpecProblemsOf(result)).toEqual([
            expect.objectContaining({
                code: 'yaml_syntax',
                pointer: '',
                params: expect.objectContaining({
                    reason: APP_SPEC_TEXT_NOT_UTF8,
                    line: 7,
                    column: 6,
                }),
            }),
        ]);
    });

    it('refuses at the byte before any other problem of the whole text (a lone carriage return after it)', () => {
        const result = validateAppSpecBytes(bytesOf(VERSION_2, LATIN1_COMMENT, '# a\rb\n'), on);
        expect(refusedAsNotUtf8(result)).toBe(true);
        expect(result.errorCount).toBe(1);
    });

    it('reads the same version 2 text as before when the switch is off', () => {
        const bytes = bytesOf(VERSION_2, LATIN1_COMMENT);
        const off = { mode: 'data-repository', appSpecV2: false } as const;
        const result = validateAppSpecBytes(bytes, off);
        expect(refusedAsNotUtf8(result)).toBe(false);
        expect(result).toEqual(validateAppSpecDocument(Buffer.from(bytes).toString('utf8'), off));
    });

    it('reads a version 1 file that is not UTF-8 as today, each such byte a U+FFFD', () => {
        const bytes = bytesOf(VERSION_1, LATIN1_COMMENT);
        const result = validateAppSpecBytes(bytes, on);
        expect(refusedAsNotUtf8(result)).toBe(false);
        expect(result).toEqual(validateAppSpecDocument(Buffer.from(bytes).toString('utf8'), on));
    });

    it.each([
        ['version 2', VERSION_2],
        ['version 1', VERSION_1],
    ])('reads a UTF-8 file of %s exactly as its text', (_name, text) => {
        expect(validateAppSpecBytes(bytesOf(text), on)).toEqual(validateAppSpecDocument(text, on));
    });

    it('measures the size in the bytes: replaced bytes do not make a file too large', () => {
        // 100,000 bytes of 0xFF are 300,000 bytes of U+FFFD: too large as text, not as bytes.
        const bytes = bytesOf(VERSION_2, '# ', new Array(100_000).fill(0xff), '\n');
        expect(bytes.length).toBeLessThan(APP_SPEC_FILE_MAX_BYTES);
        expect(
            appSpecProblemsOf(validateAppSpecDocument(Buffer.from(bytes).toString('utf8'), on))[0]
                ?.code,
        ).toBe('file_too_large');
        expect(refusedAsNotUtf8(validateAppSpecBytes(bytes, on))).toBe(true);
    });

    it('names the bytes of a file that is too large', () => {
        const bytes = bytesOf(VERSION_2, '# ', new Array(APP_SPEC_FILE_MAX_BYTES).fill(0x61), '\n');
        const [problem] = appSpecProblemsOf(validateAppSpecBytes(bytes, on));
        expect(problem).toMatchObject({ code: 'file_too_large', params: { bytes: bytes.length } });
    });

    it.each([
        ['the switch on', on],
        ['the switch off', {}],
    ])(
        'refuses a file not downloaded (no bytes) on its size alone, %s, as a file read whole is refused',
        (_name, options) => {
            const result = validateAppSpecBytes(null, options, 90_000_000);
            const read = bytesOf(
                VERSION_2,
                '# ',
                new Array(APP_SPEC_FILE_MAX_BYTES).fill(0x61),
                '\n',
            );

            expect(result.errorCount).toBe(1);
            expect(appSpecProblemsOf(result)).toEqual([
                expect.objectContaining({
                    code: 'file_too_large',
                    pointer: '',
                    params: expect.objectContaining({
                        bytes: 90_000_000,
                        maxBytes: APP_SPEC_FILE_MAX_BYTES,
                    }),
                }),
            ]);
            // The same refusal, from the same check, as for the bytes of a file too large: only the size (and the
            // sentence that names it) differs.
            const [whole] = appSpecProblemsOf(validateAppSpecBytes(read, options));
            const [unread] = appSpecProblemsOf(result);
            const sameBut = (issue: typeof whole) => ({
                ...issue,
                message: undefined,
                params: undefined,
            });
            expect(sameBut(unread)).toEqual(sameBut(whole));
            expect(whole?.params).toMatchObject({
                bytes: read.length,
                maxBytes: APP_SPEC_FILE_MAX_BYTES,
            });
        },
    );

    it('never throws for something that is not bytes', () => {
        const result = validateAppSpecBytes(42 as unknown as Uint8Array, on);
        expect(appSpecProblemsOf(result)[0]?.code).toBe('yaml_syntax');
        expect(refusedAsNotUtf8(result)).toBe(false);
    });
});
