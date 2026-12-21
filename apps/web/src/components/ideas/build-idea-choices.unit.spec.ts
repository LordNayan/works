import { describe, expect, it } from 'vitest';
import { IDEA_BUILDABLE_WORK_KINDS } from '@ever-works/contracts';
import type { IdeaBuildOptions, IdeaBuildPluginOption } from '@/lib/api/work-proposals';
import {
    initialSelection,
    newWorkChoices,
    startsFromRepository,
    tickNewlyReady,
    visibleKinds,
    workFormHref,
} from './build-idea-choices';

const plugin = (
    pluginId: string,
    changes: Partial<IdeaBuildPluginOption> = {},
): IdeaBuildPluginOption => ({
    pluginId,
    name: pluginId,
    category: 'search',
    reason: 'Because',
    alwaysOn: false,
    setup: null,
    ...changes,
});

const options = (changes: Partial<IdeaBuildOptions> = {}): IdeaBuildOptions => ({
    kinds: [...IDEA_BUILDABLE_WORK_KINDS],
    suggestedKind: null,
    buildKind: null,
    buildPluginIds: null,
    targetWorkId: null,
    plugins: [],
    works: [],
    hasMoreWorks: false,
    automaticBuilds: false,
    ...changes,
});

const NONE_OFF: ReadonlySet<string> = new Set();

describe('visibleKinds', () => {
    it('hides the types the Work form hides while they are off, and keeps the others', () => {
        expect(visibleKinds(NONE_OFF)).toContain('app');
        const kinds = visibleKinds(new Set(['app', 'blog']));
        expect(kinds).not.toContain('app');
        expect(kinds).toContain('blog');
    });
});

describe('initialSelection', () => {
    it('opens on the type the AI suggests', () => {
        expect(initialSelection(options({ suggestedKind: 'blog' }), NONE_OFF).kind).toBe('blog');
    });

    it('opens on what the last build was asked for before the suggestion', () => {
        const selection = initialSelection(
            options({ suggestedKind: 'blog', buildKind: 'directory' }),
            NONE_OFF,
        );
        expect(selection.kind).toBe('directory');
    });

    it('skips a type that is switched off', () => {
        const disabledKinds = new Set(['blog']);
        expect(initialSelection(options({ suggestedKind: 'blog' }), disabledKinds).kind).toBe(
            'website',
        );
    });

    it('ticks the plugins that are ready and leaves out the ones that need setup', () => {
        const plugins = [
            plugin('ready'),
            plugin('needs-key', { setup: 'key' }),
            plugin('needs-account', { setup: 'account' }),
            plugin('system', { alwaysOn: true }),
        ];
        expect([...initialSelection(options({ plugins }), NONE_OFF).pluginIds]).toEqual([
            'ready',
            'system',
        ]);
    });

    it('keeps a plugin unticked that was left out of the last build', () => {
        const plugins = [plugin('kept'), plugin('left-out')];
        const selection = initialSelection(
            options({ plugins, buildPluginIds: ['kept'] }),
            NONE_OFF,
        );
        expect([...selection.pluginIds]).toEqual(['kept']);
    });

    it('opens on the recorded Work, and on a new Work once that one is not editable any more', () => {
        const works = [{ id: 'w1', name: 'Garden', slug: 'garden', kind: 'directory' }];
        expect(initialSelection(options({ works, targetWorkId: 'w1' }), NONE_OFF)).toMatchObject({
            into: 'existing-work',
            workId: 'w1',
        });
        expect(initialSelection(options({ works, targetWorkId: 'gone' }), NONE_OFF)).toMatchObject({
            into: 'new-work',
            workId: null,
        });
    });
});

describe('tickNewlyReady', () => {
    it('ticks what was just set up and leaves the other choices alone', () => {
        const before = options({
            plugins: [plugin('unticked'), plugin('ticked'), plugin('locked', { setup: 'key' })],
        });
        const now = options({
            plugins: [plugin('unticked'), plugin('ticked'), plugin('locked')],
        });
        expect([...tickNewlyReady(new Set(['ticked']), before, now)]).toEqual(['ticked', 'locked']);
        expect([...tickNewlyReady(new Set(['ticked']), before, before)]).toEqual(['ticked']);
    });
});

describe('a new Work', () => {
    it('sends the type, the ticked plugins and no target', () => {
        const selection = {
            into: 'new-work' as const,
            kind: 'blog' as const,
            pluginIds: new Set(['ready']),
            workId: 'w1',
        };
        expect(newWorkChoices(selection)).toEqual({
            kind: 'blog',
            pluginIds: ['ready'],
            targetWorkId: null,
        });
    });

    it('opens the Work form on the chosen type', () => {
        expect(workFormHref('i1')).toBe('/works/new?proposal=i1');
        expect(workFormHref('i1', 'blog')).toBe('/works/new?proposal=i1&kind=blog');
    });

    it('opens the repository form for the types that start from one', () => {
        expect(startsFromRepository('repo')).toBe(true);
        expect(startsFromRepository('app')).toBe(true);
        expect(startsFromRepository('blog')).toBe(false);
        expect(workFormHref('i1', 'repo')).toBe('/works/new?kind=repo&mode=manual');
    });
});
