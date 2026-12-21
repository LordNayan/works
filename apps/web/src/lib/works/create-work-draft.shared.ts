import type { Dispatch } from 'react';
import { ROUTES } from '@/lib/constants';

/**
 * The create-Work form's typed fields, kept in this tab while the sidebar's
 * Connect button sends the person through a git provider's sign-in and back.
 * Only what they typed and plain choices go in it: never a token, a key or a
 * plugin setting.
 */
export type CreateWorkDraftFields = Record<string, string | boolean>;

/** The forms that keep a draft: the AI creator and the Repository form. */
export type CreateWorkDraftForm = 'ai-creator' | 'repository';

export interface CreateWorkDraft {
    form: CreateWorkDraftForm;
    fields: CreateWorkDraftFields;
}

/** What a create form takes to keep its typed fields across a Connect sign-in. */
export interface CreateWorkDraftProps {
    /** Fields typed before a Connect sign-in left the page; they win over the form's other seeds. */
    draft?: CreateWorkDraftFields | null;
    /** Told the typed fields on every change, so the page can keep them across a Connect sign-in. */
    onDraftChange?: Dispatch<CreateWorkDraftFields>;
}

export const CREATE_WORK_DRAFT_STORAGE_KEY = 'ever-works:create-work-draft';

const DRAFT_FORMS: readonly CreateWorkDraftForm[] = ['ai-creator', 'repository'];

/** The parameters the OAuth callback adds to the address it sends the person back to. */
const OAUTH_RETURN_PARAMS = ['oauth_connected', 'oauth_error', 'oauth_provider'];

/**
 * A long prompt in the query would ride through the provider's sign-in twice
 * encoded and can push the address past what a server accepts. The draft
 * carries the typed prompt instead.
 */
const PARAMS_LEFT_TO_THE_DRAFT = ['prompt'];

function isDraftForm(value: unknown): value is CreateWorkDraftForm {
    return DRAFT_FORMS.includes(value as CreateWorkDraftForm);
}

function isDraftValue(value: unknown): value is string | boolean {
    return typeof value === 'string' || typeof value === 'boolean';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toDraft(value: unknown): CreateWorkDraft | null {
    if (!isPlainObject(value)) {
        return null;
    }
    const form = value.form;
    const storedFields = value.fields;
    if (!isDraftForm(form)) {
        return null;
    }
    if (!isPlainObject(storedFields)) {
        return null;
    }
    const fields: CreateWorkDraftFields = {};
    for (const [name, field] of Object.entries(storedFields)) {
        if (isDraftValue(field)) {
            fields[name] = field;
        }
    }
    return { form, fields };
}

/** The stored draft, or null when nothing (or nothing readable) is stored. */
export function parseCreateWorkDraft(raw: string | null): CreateWorkDraft | null {
    if (!raw) {
        return null;
    }
    try {
        return toDraft(JSON.parse(raw));
    } catch {
        return null;
    }
}

/** The draft's fields when it was written by `form`, else null. */
export function draftFieldsFor(
    draft: CreateWorkDraft | null,
    form: CreateWorkDraftForm,
): CreateWorkDraftFields | null {
    if (draft?.form !== form) {
        return null;
    }
    return draft.fields;
}

export function draftText(fields: CreateWorkDraftFields | null, name: string): string | undefined {
    const value = fields?.[name];
    if (typeof value === 'string') {
        return value;
    }
    return undefined;
}

export function draftFlag(fields: CreateWorkDraftFields | null, name: string): boolean | undefined {
    const value = fields?.[name];
    if (typeof value === 'boolean') {
        return value;
    }
    return undefined;
}

/** Stores the draft, or forgets it when there is none. Blocked storage only means no draft. */
export function saveCreateWorkDraft(draft: CreateWorkDraft | null): void {
    try {
        if (draft) {
            window.sessionStorage.setItem(CREATE_WORK_DRAFT_STORAGE_KEY, JSON.stringify(draft));
            return;
        }
        window.sessionStorage.removeItem(CREATE_WORK_DRAFT_STORAGE_KEY);
    } catch {
        // Private mode or a full storage: the form comes back blank, as before.
    }
}

export function clearCreateWorkDraft(): void {
    saveCreateWorkDraft(null);
}

export function readStoredCreateWorkDraft(): string | null {
    try {
        return window.sessionStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY);
    } catch {
        return null;
    }
}

/**
 * Where the Connect button's sign-in sends the person back to: this form, in
 * the mode and kind on screen, with the rest of the address it was opened with.
 */
export function createWorkReturnPath(currentSearch: string, mode: string, kind: string): string {
    const params = new URLSearchParams(currentSearch);
    for (const name of [...OAUTH_RETURN_PARAMS, ...PARAMS_LEFT_TO_THE_DRAFT]) {
        params.delete(name);
    }
    params.set('mode', mode);
    params.set('kind', kind);
    return `${ROUTES.DASHBOARD_WORKS_NEW}?${params.toString()}`;
}
