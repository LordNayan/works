/**
 * The bytes of `.works/works.yml` made into text, for the YAML step of a file of App spec version 2 and newer (S1 §1:
 * a document is UTF-8).
 *
 * A text read as a string has already been decoded, and a decoder that replaces cannot be undone: each byte that is not
 * UTF-8 became U+FFFD, the same character a person may have typed. Only the bytes tell the two apart, so a reader that
 * has them hands them here. The text this gives is the one the replacing decoder gives (`Buffer#toString('utf8')`, a
 * byte order mark kept), so a file that is UTF-8 reads exactly as before and a version 1 file reads as today in every
 * case; the first byte that is not UTF-8 is kept beside it, for the step to refuse a file of version 2 at that byte.
 *
 * Pure and without I/O; never throws.
 */

/** The `reason` of the `yaml_syntax` that refuses a file of version 2 whose bytes are not UTF-8. */
export const APP_SPEC_TEXT_NOT_UTF8 = 'NOT_UTF8';

/** Where the first byte that is not UTF-8 is. */
export interface AppSpecTextNotUtf8 {
    /** In the bytes: where the first sequence that is not UTF-8 starts (Rust's `valid_up_to`). */
    readonly byte: number;
    /** In {@link AppSpecTextOfBytes.text}: where the U+FFFD that stands for it is. */
    readonly offset: number;
}

/** A file's bytes made into text. */
export interface AppSpecTextOfBytes {
    /** The text as the replacing decoder makes it: a byte that is not UTF-8 reads as U+FFFD, a BOM is kept. */
    readonly text: string;
    /** The file's size, in bytes. */
    readonly bytes: number;
    /** The first byte that is not UTF-8, or `null` when the whole file is UTF-8. */
    readonly notUtf8: AppSpecTextNotUtf8 | null;
}

const FATAL = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const REPLACING = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * The well-formed sequences of more than one byte (Unicode 15, table 3-7): for each range of lead bytes, how many bytes
 * follow it and the range of the first of them (every other one is 0x80–0xBF). This is what leaves out overlong forms
 * (0xE0, 0xF0), surrogates (0xED) and everything above U+10FFFF (0xF4); a lead byte that is not here starts nothing.
 */
const SEQUENCES: readonly (readonly [
    from: number,
    to: number,
    follow: number,
    low: number,
    high: number,
])[] = [
    [0xc2, 0xdf, 1, 0x80, 0xbf],
    [0xe0, 0xe0, 2, 0xa0, 0xbf],
    [0xe1, 0xec, 2, 0x80, 0xbf],
    [0xed, 0xed, 2, 0x80, 0x9f],
    [0xee, 0xef, 2, 0x80, 0xbf],
    [0xf0, 0xf0, 3, 0x90, 0xbf],
    [0xf1, 0xf3, 3, 0x80, 0xbf],
    [0xf4, 0xf4, 3, 0x80, 0x8f],
];

/** The length of the well-formed sequence at `at`, or 0 when the bytes there are not UTF-8 (a cut-off one too). */
function sequenceAt(bytes: Uint8Array, at: number): number {
    const lead = bytes[at];
    if (lead < 0x80) return 1;
    const row = SEQUENCES.find(([from, to]) => lead >= from && lead <= to);
    if (row === undefined) return 0;
    const [, , follow, low, high] = row;
    for (let index = 1; index <= follow; index += 1) {
        const next = bytes[at + index];
        const min = index === 1 ? low : 0x80;
        const max = index === 1 ? high : 0xbf;
        if (next === undefined || next < min || next > max) return 0;
    }
    return follow + 1;
}

/** Where the first sequence that is not UTF-8 starts (Rust's `valid_up_to`), or the length when there is none. */
export function utf8ValidUpTo(bytes: Uint8Array): number {
    let at = 0;
    while (at < bytes.length) {
        const length = sequenceAt(bytes, at);
        if (length === 0) return at;
        at += length;
    }
    return bytes.length;
}

/** The text of a file's bytes, and where its first byte that is not UTF-8 is. */
export function appSpecTextOfBytes(bytes: Uint8Array): AppSpecTextOfBytes {
    try {
        return { text: FATAL.decode(bytes), bytes: bytes.length, notUtf8: null };
    } catch {
        const byte = utf8ValidUpTo(bytes);
        return {
            text: REPLACING.decode(bytes),
            bytes: bytes.length,
            // The bytes before it are UTF-8, so their text is exactly the start of the replacing decoder's.
            notUtf8: { byte, offset: REPLACING.decode(bytes.subarray(0, byte)).length },
        };
    }
}
