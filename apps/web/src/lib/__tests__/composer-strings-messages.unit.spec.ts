import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { localeNames, readLocaleBundle } from './locale-messages';

/**
 * The Missions quick-add checks, the Ideas, Missions and Agents example prompts, the prompt
 * composer's upload announcements, attach menu, attachment strip, preview and dictation, and the
 * upload errors were English literals. Every locale must carry them translated, with the same
 * placeholders as English, and each plural must format for one, a few and many files.
 */
const PATHS = [
    'dashboard.missionsPage.quickAdd.uploading',
    'dashboard.missionsPage.quickAdd.uploadFailed',
    'dashboard.missionsPage.quickAdd.startInChat',
    'dashboard.missionsPage.quickAdd.examples',
    'dashboard.ideasPage.quickAdd.examples',
    'dashboard.agentsPage.prompt.examples',
    'common.promptComposer',
    'common.uploadErrors',
] as const;

const COUNTS = [1, 2, 5, 21];
const SAMPLE_VALUES = {
    progress: 40,
    name: 'notes.txt',
    size: '128 KB',
    failed: 1,
    index: 2,
    status: 413,
};

type Tree = { [key: string]: string | Tree };
type Format = (key: string, values: typeof SAMPLE_VALUES & { count: number }) => string;

function at(root: Tree, path: string): string | Tree | undefined {
    let node: string | Tree | undefined = root;
    for (const key of path.split('.')) {
        if (node === undefined || typeof node === 'string') {
            return undefined;
        }
        node = node[key];
    }
    return node;
}

function leaves(root: Tree, path: string): string[] {
    const node = at(root, path);
    if (typeof node === 'string') {
        return [path];
    }
    if (node === undefined) {
        return [];
    }
    return Object.keys(node).flatMap((key) => leaves(root, `${path}.${key}`));
}

function placeholders(message: string): string[] {
    const names = [...message.matchAll(/\{\s*([A-Za-z0-9_]+)\s*[,}]/g)].map((match) => match[1]);
    return [...new Set(names)].sort();
}

const en = readLocaleBundle('en') as Tree;
const enLeaves = PATHS.flatMap((path) => leaves(en, path));

describe('Missions quick-add and composer upload strings', () => {
    it('covers every path in en.json', () => {
        expect(localeNames()).toHaveLength(21);
        expect(enLeaves).toHaveLength(82);
    });

    it.each(localeNames())('is complete, valid and translated in %s', (locale) => {
        const bundle = readLocaleBundle(locale) as Tree;
        const errors: string[] = [];
        const format = createTranslator({
            locale,
            messages: bundle,
            onError: (error) => errors.push(error.message),
        }) as unknown as Format;

        for (const path of enLeaves) {
            const message = at(bundle, path);
            const english = at(en, path) as string;
            expect(typeof message, `${locale}: ${path}`).toBe('string');
            expect(placeholders(message as string), `${locale}: ${path}`).toEqual(
                placeholders(english),
            );
            if (locale !== 'en') {
                expect(message, `${locale}: ${path} is the English text`).not.toBe(english);
            }
            for (const count of COUNTS) {
                format(path, { ...SAMPLE_VALUES, count });
            }
        }

        expect(errors).toEqual([]);
    });
});
