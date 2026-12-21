import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The ideographic full stop "。" belongs to Chinese and Japanese only. Strings
 * copied from those files into another locale kept it, so Russian and Arabic
 * sentences ended with "。" on screen.
 */

// Vitest's root is `apps/web` (see vitest.config.ts).
const MESSAGES_DIR = resolve(process.cwd(), 'messages');

const IDEOGRAPHIC_FULL_STOP = '。';
const LOCALES_THAT_USE_IT = new Set(['ja', 'zh']);

type Tree = { [key: string]: string | Tree };

function messagesWith(node: Tree, needle: string, prefix = ''): string[] {
    return Object.entries(node).flatMap(([key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'string') {
            return value.includes(needle) ? [path] : [];
        }
        return messagesWith(value, needle, path);
    });
}

const otherLocales = readdirSync(MESSAGES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/, ''))
    .filter((locale) => !LOCALES_THAT_USE_IT.has(locale));

describe('locale punctuation', () => {
    it('finds the locale files', () => {
        expect(otherLocales).toContain('en');
        expect(otherLocales).toContain('ru');
        expect(otherLocales).toContain('ar');
    });

    it.each(otherLocales)('%s has no ideographic full stop', (locale) => {
        const file = resolve(MESSAGES_DIR, `${locale}.json`);
        const tree = JSON.parse(readFileSync(file, 'utf8')) as Tree;
        expect(messagesWith(tree, IDEOGRAPHIC_FULL_STOP)).toEqual([]);
    });
});
