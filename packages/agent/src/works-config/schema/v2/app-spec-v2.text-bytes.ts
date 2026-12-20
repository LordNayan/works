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
 * Where the first sequence that is not UTF-8 starts, or the length when there is none (Unicode 15, table 3-7: no
 * overlong form, no surrogate, nothing above U+10FFFF; a sequence cut off at the end is not UTF-8 either).
 */
export function utf8ValidUpTo(bytes: Uint8Array): number {
    let at = 0;
    while (at < bytes.length) {
        const lead = bytes[at];
        if (lead < 0x80) {
            at += 1;
            continue;
        }
        let follow: number;
        let low = 0x80;
        let high = 0xbf;
        if (lead >= 0xc2 && lead <= 0xdf) {
            follow = 1;
        } else if (lead >= 0xe0 && lead <= 0xef) {
            follow = 2;
            if (lead === 0xe0) low = 0xa0;
            if (lead === 0xed) high = 0x9f;
        } else if (lead >= 0xf0 && lead <= 0xf4) {
            follow = 3;
            if (lead === 0xf0) low = 0x90;
            if (lead === 0xf4) high = 0x8f;
        } else {
            return at;
        }
        for (let index = 1; index <= follow; index += 1) {
            const next = bytes[at + index];
            const [min, max] = index === 1 ? [low, high] : [0x80, 0xbf];
            if (next === undefined || next < min || next > max) return at;
        }
        at += follow + 1;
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
