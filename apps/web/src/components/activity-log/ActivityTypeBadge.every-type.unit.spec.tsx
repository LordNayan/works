import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import { localeMessages, localeNames, readLocaleBundle } from '@/lib/__tests__/locale-messages';
import { ActivityTypeBadge } from './ActivityTypeBadge';

/**
 * Every value of the API's `ActivityActionType` enum is a type a row on
 * /activity can carry. A type the badge does not map shows its raw wire value
 * ("agent run failed") in every locale, so each one is rendered from each
 * locale's own bundle, with no English underneath. The Live Feed names the same
 * rows through `dashboard.feed.narration.<key>`: every key the narrator tables
 * use must resolve on a page in any locale.
 */

const REPO_ROOT = resolve(process.cwd(), '../..');
const ACTION_TYPES_SOURCE = 'packages/agent/src/entities/activity-log.types.ts';
const NARRATION_SOURCE = 'packages/agent/src/activity-log/feed-narration.ts';
const MISSING = '[missing message]';

const LIFECYCLE_NARRATION_KEYS = [
    'agentArchived',
    'agentDeleted',
    'taskBlockerAdded',
    'taskBlockerRemoved',
] as const;
const NARRATION_VALUES = {
    actor: 'Example agent',
    b: (chunks: string) => `[${chunks}]`,
};

type Messages = ReturnType<typeof localeMessages>;

/** Types whose label is the same word in English and in these locales. */
const SAME_AS_ENGLISH_IN: Record<string, string[]> = {
    app_fork: ['de', 'es', 'fr', 'id', 'it', 'nl', 'pl', 'pt'],
    app_upstream: ['de', 'nl'],
    import: ['de', 'fr', 'pl'],
    export: ['de', 'fr'],
    user_login: ['pt'],
};

/** A locale's own file, typed like the English one it mirrors. */
function ownBundle(locale: string): Messages {
    return JSON.parse(
        readFileSync(resolve(process.cwd(), 'messages', `${locale}.json`), 'utf8'),
    ) as Messages;
}

function readSource(path: string): string {
    return readFileSync(resolve(REPO_ROOT, path), 'utf8');
}

/** Every match of `pattern`, and how many lines `line` says should have matched. */
function parse(
    source: string,
    pattern: RegExp,
    line: RegExp,
): { values: string[]; expected: number } {
    const values = [...source.matchAll(pattern)].map((match) => match[1]);
    const expected = source.split('\n').filter((text) => line.test(text)).length;
    return { values, expected };
}

function serverActionTypes(): { values: string[]; expected: number } {
    const source = readSource(ACTION_TYPES_SOURCE);
    const start = source.indexOf('export enum ActivityActionType {');
    const end = source.indexOf('\n}', start);
    const body = source.slice(start, end);
    return parse(body, /^\s+[A-Z0-9_]+\s*=\s*['"]([a-z0-9_]+)['"]/gm, /^\s+[A-Z0-9_]+\s*=/);
}

function narrationKeys(): { values: string[]; expected: number } {
    const source = readSource(NARRATION_SOURCE);
    return parse(source, /\bkey:\s*['"]([A-Za-z0-9]+)['"]/g, /\bkey:\s*[`'"]/);
}

function ignoreError(): void {
    // A missing message renders MISSING, which the assertions report.
}

function rawLabel(actionType: string): string {
    return actionType.replace(/_/g, ' ');
}

/** The badge text of every type, rendered with `messages` and nothing else. */
function renderLabels(
    locale: string,
    messages: AbstractIntlMessages,
    types: string[],
): Map<string, string> {
    const { container } = render(
        <NextIntlClientProvider
            locale={locale}
            messages={messages}
            onError={ignoreError}
            getMessageFallback={() => MISSING}
        >
            {types.map((type) => (
                <div key={type} data-type={type}>
                    <ActivityTypeBadge actionType={type} />
                </div>
            ))}
        </NextIntlClientProvider>,
    );

    const labels = new Map<string, string>();
    container.querySelectorAll('[data-type]').forEach((row, index) => {
        labels.set(types[index], row.textContent ?? '');
    });
    cleanup();
    return labels;
}

function mayEqualEnglish(type: string, locale: string): boolean {
    const locales = SAME_AS_ENGLISH_IN[type] ?? [];
    return locales.includes(locale);
}

describe('ActivityTypeBadge: every type the API writes', () => {
    afterEach(() => {
        cleanup();
    });

    const parsed = serverActionTypes();
    const types = parsed.values;

    it('reads every action type from the API enum', () => {
        expect(types.length).toBe(parsed.expected);
        expect(types.length).toBeGreaterThanOrEqual(200);
        expect(types).toContain('agent_run_failed');
        expect(types).toContain('task_blocker_removed');
    });

    it('names every type in English, never with its raw value', () => {
        const labels = renderLabels('en', readLocaleBundle('en'), types);

        const unnamed = types.filter((type) => {
            const label = labels.get(type);
            return label === MISSING || label === rawLabel(type);
        });
        expect(unnamed).toEqual([]);
    });

    it('names every type from each locale bundle, in that locale', () => {
        const english = renderLabels('en', readLocaleBundle('en'), types);
        const problems: string[] = [];

        for (const locale of localeNames()) {
            if (locale === 'en') {
                continue;
            }
            const labels = renderLabels(locale, readLocaleBundle(locale), types);
            for (const type of types) {
                const label = labels.get(type);
                const missing = label === MISSING || label === rawLabel(type);
                const sameAsEnglish = label === english.get(type);
                if (missing) {
                    problems.push(`${locale}: ${type} shows "${label}"`);
                    continue;
                }
                if (sameAsEnglish && !mayEqualEnglish(type, locale)) {
                    problems.push(`${locale}: ${type} is the English "${label}"`);
                }
            }
        }

        expect(problems).toEqual([]);
    });

    it('has a Live Feed line for every narrated type on a page in every locale', () => {
        const narrated = narrationKeys();
        const keys = narrated.values;
        expect(keys.length).toBe(narrated.expected);
        expect(keys.length).toBeGreaterThanOrEqual(48);

        const missing: string[] = [];
        for (const locale of localeNames()) {
            const narration = localeMessages(locale).dashboard.feed.narration as Record<
                string,
                unknown
            >;
            for (const key of keys) {
                if (typeof narration[key] !== 'string') {
                    missing.push(`${locale}: ${key}`);
                }
            }
        }

        expect(missing).toEqual([]);
    });

    it('translates the Live Feed lines for archived and deleted agents and task blockers', () => {
        const english = ownBundle('en');
        const problems: string[] = [];

        for (const locale of localeNames()) {
            const messages = ownBundle(locale);
            const narrate = createTranslator({
                locale,
                messages,
                namespace: 'dashboard.feed.narration',
                onError: ignoreError,
                getMessageFallback: () => MISSING,
            });
            for (const key of LIFECYCLE_NARRATION_KEYS) {
                const line = narrate.markup(key, NARRATION_VALUES);
                if (!line.includes('[Example agent]')) {
                    problems.push(`${locale}: ${key} renders "${line}"`);
                    continue;
                }
                const englishLine = english.dashboard.feed.narration[key];
                const sameAsEnglish =
                    locale !== 'en' && messages.dashboard.feed.narration[key] === englishLine;
                if (sameAsEnglish) {
                    problems.push(`${locale}: ${key} is the English text`);
                }
            }
        }

        expect(problems).toEqual([]);
    });
});
