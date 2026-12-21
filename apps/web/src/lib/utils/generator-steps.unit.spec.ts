import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import type { GenerateStatus } from '@/lib/api/types-only';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { getItemsProcessedText, getStepText } from './generator-steps';

function progressTranslator(locale: string) {
    return createTranslator({
        locale,
        messages: localeMessages(locale),
        namespace: 'dashboard.workDetail.progress',
    });
}

function itemsText(locale: string, itemsProcessed?: number) {
    const t = progressTranslator(locale);
    const status = { step: 'generate-items', itemsProcessed } as GenerateStatus;
    return getItemsProcessedText(status, (count) => t('itemsGenerated', { count }));
}

describe('getItemsProcessedText', () => {
    it('counts the generated items in the language of the page', () => {
        expect(itemsText('fr', 27)).toBe('27 éléments générés');
        expect(itemsText('de', 27)).toBe('27 Elemente generiert');
    });

    it('uses the singular for one item', () => {
        expect(itemsText('en', 1)).toBe('1 item generated');
        expect(itemsText('en', 27)).toBe('27 items generated');
        expect(itemsText('fr', 1)).toBe('1 élément généré');
    });

    it('follows the plural rules of each language', () => {
        expect(itemsText('ru', 1)).toBe('Создан 1 элемент');
        expect(itemsText('ru', 3)).toBe('Создано 3 элемента');
        expect(itemsText('ru', 5)).toBe('Создано 5 элементов');
        expect(itemsText('pl', 22)).toBe('Wygenerowano 22 elementy');
    });

    it('says nothing until an item exists', () => {
        expect(itemsText('en', 0)).toBeUndefined();
        expect(itemsText('en', undefined)).toBeUndefined();
        expect(getItemsProcessedText(undefined, () => 'unused')).toBeUndefined();
    });
});

function stepText(locale: string, status: Partial<GenerateStatus> | undefined) {
    const t = progressTranslator(locale);
    return getStepText(status as GenerateStatus | undefined, t('steps.processing'), (key) =>
        t(`steps.${key}`),
    );
}

describe('getStepText', () => {
    it('names a pipeline step in the language of the page', () => {
        const status = { step: 'Executing: Generate Items', stepName: 'Generate Items' };
        expect(stepText('de', status)).toBe('Elemente generieren');
        expect(stepText('fr', status)).toBe('Génération des éléments');
        expect(stepText('en', status)).toBe('Generating items');
    });

    it('names the standard pipeline steps', () => {
        expect(stepText('de', { step: 'Executing: Web Search', stepName: 'Web Search' })).toBe(
            'Im Web suchen',
        );
        expect(stepText('ja', { step: 'x', stepName: 'Markdown Generation' })).toBe(
            'Markdown コンテンツを生成',
        );
    });

    it('names a step the API reports by its id', () => {
        expect(stepText('de', { step: 'syncing' })).toBe(
            'Mit dem Quell-Repository synchronisieren',
        );
    });

    it("keeps the API's text for a step it does not know", () => {
        expect(stepText('de', { step: 'Executing: Setup Codex', stepName: 'Setup Codex' })).toBe(
            'Setup Codex',
        );
        expect(stepText('de', { step: '12 items generated' })).toBe('12 items generated');
    });

    it('says the generic text before the first step', () => {
        expect(stepText('de', undefined)).toBe('Verarbeiten…');
        expect(stepText('de', { stepName: 'Generate Items' })).toBe('Verarbeiten…');
    });
});
