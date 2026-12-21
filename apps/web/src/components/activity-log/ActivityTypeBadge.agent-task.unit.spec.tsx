import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityTypeBadge } from './ActivityTypeBadge';

/**
 * The agent and task rows the API now writes for a person's own actions:
 * an Agent created, archived or deleted, a blocker removed, the next
 * occurrence of a recurring Task created. A type `TYPE_TO_I18N` does not name
 * falls through to the raw wire value ("agent archived") in every locale, so
 * the badge is rendered from the real German bundle and the labels are
 * asserted in all 21 bundles.
 */

const MESSAGES_DIR = resolve(process.cwd(), 'messages');

const state = vi.hoisted(() => ({ locale: 'de' }));

vi.mock('next-intl', async () => {
    const { readFileSync: read } = await import('node:fs');
    const { resolve: resolvePath } = await import('node:path');

    return {
        useTranslations: (namespace: string) => (key: string) => {
            const bundle = JSON.parse(
                read(resolvePath(process.cwd(), 'messages', `${state.locale}.json`), 'utf8'),
            ) as Record<string, unknown>;

            let node: unknown = bundle;
            for (const part of `${namespace}.${key}`.split('.')) {
                if (node === null || typeof node !== 'object') return undefined;
                node = (node as Record<string, unknown>)[part];
            }
            return node;
        },
    };
});

/** actionType → its `dashboard.activity.filters.types` leaf. */
const AGENT_TASK_TYPES: ReadonlyArray<[string, string]> = [
    ['agent_created', 'agentCreated'],
    ['agent_archived', 'agentArchived'],
    ['agent_deleted', 'agentDeleted'],
    ['task_blocker_removed', 'taskBlockerRemoved'],
    ['task_recurrence_fired', 'taskRecurrenceFired'],
];

function bundle(locale: string) {
    return JSON.parse(readFileSync(resolve(MESSAGES_DIR, `${locale}.json`), 'utf8')) as {
        dashboard?: { activity?: { filters?: { types?: Record<string, string> } } };
    };
}

describe('ActivityTypeBadge: the agent and task rows', () => {
    afterEach(() => cleanup());

    it.each(AGENT_TASK_TYPES)(
        'renders %s with its translated label, not the raw value',
        (type, leaf) => {
            state.locale = 'de';
            const label = bundle('de').dashboard?.activity?.filters?.types?.[leaf];
            expect(typeof label).toBe('string');

            render(<ActivityTypeBadge actionType={type} />);

            expect(screen.getByText(label as string)).toBeInTheDocument();
            expect(screen.queryByText(type.replace(/_/g, ' '))).not.toBeInTheDocument();
        },
    );

    it('renders five distinct labels for the five types', () => {
        state.locale = 'en';
        const labels = AGENT_TASK_TYPES.map(([type]) => {
            const { container, unmount } = render(<ActivityTypeBadge actionType={type} />);
            const text = container.textContent;
            unmount();
            return text;
        });

        expect(new Set(labels).size).toBe(AGENT_TASK_TYPES.length);
    });

    it('carries every label in every bundled locale', () => {
        const locales = readdirSync(MESSAGES_DIR)
            .filter((file) => file.endsWith('.json'))
            .map((file) => file.replace('.json', ''));
        expect(locales.length).toBeGreaterThanOrEqual(21);

        const missing: string[] = [];
        for (const locale of locales) {
            const types = bundle(locale).dashboard?.activity?.filters?.types ?? {};
            for (const [, leaf] of AGENT_TASK_TYPES) {
                const label = types[leaf];
                const present = typeof label === 'string' && label.length > 0;
                if (!present) {
                    missing.push(`${locale}:${leaf}`);
                }
            }
        }

        expect(missing).toEqual([]);
    });
});
