import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidRedirectUrl } from '@/lib/utils/url';
import {
    CREATE_WORK_DRAFT_STORAGE_KEY,
    clearCreateWorkDraft,
    createWorkReturnPath,
    draftFieldsFor,
    draftFlag,
    draftText,
    parseCreateWorkDraft,
    readStoredCreateWorkDraft,
    saveCreateWorkDraft,
} from './create-work-draft.shared';

describe('createWorkReturnPath', () => {
    it('comes back to the form on screen, its mode and kind', () => {
        expect(createWorkReturnPath('', 'ai', 'blog')).toBe('/works/new?mode=ai&kind=blog');
    });

    it('keeps the rest of the address and replaces a stale mode or kind', () => {
        const path = createWorkReturnPath(
            '?proposal=p-1&mode=manual&kind=website',
            'ai',
            'directory',
        );

        expect(path).toBe('/works/new?proposal=p-1&mode=ai&kind=directory');
    });

    it('drops the previous sign-in’s markers and leaves the prompt to the draft', () => {
        const path = createWorkReturnPath(
            '?mode=ai&kind=blog&oauth_connected=true&oauth_provider=github&oauth_error=x&prompt=Hello',
            'ai',
            'blog',
        );

        expect(path).toBe('/works/new?mode=ai&kind=blog');
    });

    it('is an address the OAuth callback accepts', () => {
        const path = createWorkReturnPath('?proposal=p 1&blueprint=b%2F1', 'manual', 'app');

        expect(isValidRedirectUrl(path)).toBe(true);
        expect(path.startsWith('/')).toBe(true);
    });
});

describe('parseCreateWorkDraft', () => {
    it('reads back what was saved', () => {
        const draft = {
            form: 'ai-creator' as const,
            fields: { workName: 'Remote tools', slugDirty: true },
        };

        expect(parseCreateWorkDraft(JSON.stringify(draft))).toEqual(draft);
    });

    it.each([
        ['nothing', null],
        ['broken JSON', '{'],
        ['an array', '[]'],
        ['an unknown form', JSON.stringify({ form: 'import', fields: {} })],
        ['fields that are not an object', JSON.stringify({ form: 'repository', fields: 'x' })],
    ])('answers null for %s', (_label, raw) => {
        expect(parseCreateWorkDraft(raw)).toBeNull();
    });

    it('keeps only text and yes/no fields', () => {
        const raw = JSON.stringify({
            form: 'repository',
            fields: { name: 'tools', slugDirty: false, count: 3, nested: { a: 1 }, nothing: null },
        });

        expect(parseCreateWorkDraft(raw)?.fields).toEqual({ name: 'tools', slugDirty: false });
    });
});

describe('draft fields', () => {
    const draft = {
        form: 'ai-creator' as const,
        fields: { workName: 'Tools', organization: true },
    };

    it('belong to the form that wrote them', () => {
        expect(draftFieldsFor(draft, 'ai-creator')).toEqual(draft.fields);
        expect(draftFieldsFor(draft, 'repository')).toBeNull();
        expect(draftFieldsFor(null, 'ai-creator')).toBeNull();
    });

    it('are read with their own type only', () => {
        expect(draftText(draft.fields, 'workName')).toBe('Tools');
        expect(draftText(draft.fields, 'organization')).toBeUndefined();
        expect(draftFlag(draft.fields, 'organization')).toBe(true);
        expect(draftFlag(draft.fields, 'workName')).toBeUndefined();
        expect(draftText(null, 'workName')).toBeUndefined();
    });
});

describe('the stored draft', () => {
    afterEach(() => {
        window.sessionStorage.clear();
        vi.restoreAllMocks();
    });

    it('lives in this tab’s session storage until cleared', () => {
        saveCreateWorkDraft({ form: 'repository', fields: { name: 'tools' } });

        expect(parseCreateWorkDraft(readStoredCreateWorkDraft())).toEqual({
            form: 'repository',
            fields: { name: 'tools' },
        });
        expect(window.localStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY)).toBeNull();

        clearCreateWorkDraft();
        expect(readStoredCreateWorkDraft()).toBeNull();
    });

    it('is simply missing when storage is blocked', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('SecurityError');
        });

        expect(() => saveCreateWorkDraft({ form: 'repository', fields: {} })).not.toThrow();
        expect(readStoredCreateWorkDraft()).toBeNull();
    });
});
