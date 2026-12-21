import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { localeNames, readLocaleBundle } from './locale-messages';

/**
 * The chat's change card, the dialog that starts a change, the unsent-message bar and the
 * attachment chips were English in every locale: copied in English into the other bundles, or
 * missing from them. Every locale must carry these strings translated, with the same placeholders
 * as English, and each message must format to its own text.
 */
const PATHS = [
    'dashboard.aiChat.changeCard',
    'dashboard.workDetail.requestChange',
    'dashboard.aiChat.sendFailure',
    'dashboard.aiChat.attachments',
] as const;

/** Step names these languages write the same way as English. */
const SAME_AS_ENGLISH_IN: Record<string, readonly string[]> = {
    'dashboard.aiChat.changeCard.stepBuild': ['de', 'fr', 'id', 'it', 'nl', 'pt'],
    'dashboard.aiChat.changeCard.stepLive': ['de', 'nl'],
    'dashboard.aiChat.changeCard.stepPullRequest': ['nl', 'vi'],
};

const SAMPLE_VALUES: Record<string, string> = {
    slug: 'fix-login-redirect',
    work: 'Team Handbook',
    step: 'Build',
    agent: 'Release Helper',
    size: '31 KB',
    max: '25 KB',
    name: 'notes.pdf',
};

type Tree = { [key: string]: string | Tree };
type Translate = (key: string, values: Record<string, string>) => string;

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

function mayMatchEnglish(path: string, locale: string): boolean {
    const locales = SAME_AS_ENGLISH_IN[path] ?? [];
    return locales.includes(locale);
}

function withSampleValues(message: string): string {
    return message.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => SAMPLE_VALUES[name]);
}

const en = readLocaleBundle('en') as Tree;
const enLeaves = PATHS.flatMap((path) => leaves(en, path));

describe('chat change card, send failure and attachment strings', () => {
    it('covers every path in en.json', () => {
        expect(localeNames()).toHaveLength(21);
        expect(enLeaves).toHaveLength(42);
    });

    it.each(localeNames())('is complete, valid and translated in %s', (locale) => {
        const bundle = readLocaleBundle(locale) as Tree;
        const errors: string[] = [];
        const translate = createTranslator({
            locale,
            messages: bundle,
            onError: (error) => errors.push(error.message),
        }) as unknown as Translate;

        for (const path of enLeaves) {
            const message = at(bundle, path);
            const english = at(en, path) as string;
            expect(typeof message, `${locale}: ${path}`).toBe('string');
            const text = message as string;
            expect(placeholders(text), `${locale}: ${path}`).toEqual(placeholders(english));
            const englishAllowed = locale === 'en' || mayMatchEnglish(path, locale);
            if (!englishAllowed) {
                expect(text, `${locale}: ${path} is the English text`).not.toBe(english);
            }
            expect(translate(path, SAMPLE_VALUES), `${locale}: ${path}`).toBe(
                withSampleValues(text),
            );
        }

        expect(errors).toEqual([]);
    });
});
