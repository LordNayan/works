import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import { localeNames, readLocaleBundle } from './locale-messages';

/**
 * Dashboard copy that showed in English on translated pages: written in English inside the
 * components, or copied in English into the other bundles. `next-intl` falls back to English per
 * leaf, so a leaf missing from one bundle shows English there and nothing fails. Every leaf under
 * these paths must exist in all 21 bundles, format, keep its placeholders, and be that language's
 * own text.
 */
const PATHS = [
    'dashboard.workDetail.members.invite.modes',
    'dashboard.workDetail.members.invite.ownerClaim',
    'dashboard.workDetail.members.invite.errors.providerUsernameRequired',
    'dashboard.workDetail.members.pendingInvitations',
    'dashboard.workDetail.deploy.noTokenAlert.unknownProvider',
    'dashboard.workDetail.deploy.form.deployment.unknownProvider',
    'dashboard.workDetail.progress.itemsGenerated',
    'dashboard.workDetail.progress.steps',
    'dashboard.workDetail.generator.templateSwitched',
    'dashboard.workDetail.tabs.pullRequests',
    'dashboard.workDetail.tabs.tooltips.pullRequests',
    'dashboard.missionDetail.tabs',
    'notifications-v2.emails',
    'dashboard.ideasPage.filters',
    'dashboard.ideasPage.quickAdd.uploading',
    'dashboard.ideasPage.quickAdd.uploadFailed',
    'dashboard.ideasPage.quickAdd.startInChat',
    'dashboard.ideasPage.toasts.ideaDismissError',
    'dashboard.proposals.actions.createAgent',
    'dashboard.workDetail.items.addModal.categoriesRequired',
    'dashboard.workDetail.items.addModal.errors.requiredFields',
    'dashboard.settings.data.sections',
    'dashboard.settings.apiKeys.integration.ownerOnly',
] as const;

/** An identifier, the same in every language. */
const SAME_IN_EVERY_LOCALE = new Set([
    'dashboard.workDetail.members.invite.ownerClaim.usernamePlaceholder',
]);

/** Where a language writes the word as English does. */
const SAME_AS_ENGLISH_IN: Record<string, string[]> = {
    'dashboard.workDetail.tabs.pullRequests': ['nl'],
    'dashboard.missionDetail.tabs.agents': ['fr'],
    'notifications-v2.emails.columns.direction': ['fr'],
    'dashboard.settings.data.sections.agents': ['fr', 'vi'],
    'dashboard.settings.data.sections.tasks': ['vi'],
};

const SAMPLE_VALUES = {
    count: 3,
    date: '2026-12-21 10:00',
    provider: 'Example',
    address: 'team@example.com',
    strong: (chunks: string) => `<strong>${chunks}</strong>`,
};

type Tree = { [key: string]: string | Tree };
type Format = { markup: (key: string, values: typeof SAMPLE_VALUES) => string };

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

function tags(message: string): string[] {
    return [...message.matchAll(/<\/?([A-Za-z0-9_]+)>/g)].map((match) => match[0]);
}

const en = readLocaleBundle('en') as Tree;
const enLeaves = PATHS.flatMap((path) => leaves(en, path));

describe('dashboard copy moved out of the components', () => {
    it('covers every path in en.json', () => {
        expect(localeNames()).toHaveLength(21);
        for (const path of PATHS) {
            expect(leaves(en, path).length, path).toBeGreaterThan(0);
        }
    });

    it.each(localeNames())('is complete, valid and translated in %s', (locale) => {
        const bundle = readLocaleBundle(locale) as Tree;
        const isEnglish = locale === 'en';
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
            expect((message as string).trim(), `${locale}: ${path}`).not.toBe('');
            expect(placeholders(message as string), `${locale}: ${path}`).toEqual(
                placeholders(english),
            );
            expect(tags(message as string), `${locale}: ${path}`).toEqual(tags(english));
            const sameInThisLocale = SAME_AS_ENGLISH_IN[path]?.includes(locale) ?? false;
            const mustDifferFromEnglish =
                !isEnglish && !SAME_IN_EVERY_LOCALE.has(path) && !sameInThisLocale;
            if (mustDifferFromEnglish) {
                expect(message, `${locale}: ${path} is the English text`).not.toBe(english);
            }
            format.markup(path, SAMPLE_VALUES);
        }

        expect(errors).toEqual([]);
    });
});

describe('integration keys rule', () => {
    it('names the Organization admins who may create keys alongside the workspace owner', () => {
        const rule = at(en, 'dashboard.settings.apiKeys.integration.ownerOnly');

        expect(rule).toMatch(/workspace owner or an Organization admin can create/);
    });
});
