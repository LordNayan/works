import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api, getAuth, revalidate, disabledKinds } = vi.hoisted(() => ({
    api: {
        build: vi.fn(),
        buildOptions: vi.fn(),
        recordBuildChoices: vi.fn(),
        improveWork: vi.fn(),
    },
    getAuth: vi.fn(),
    revalidate: vi.fn(),
    disabledKinds: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: revalidate }));
vi.mock('next/navigation', () => ({
    redirect: (path: string) => {
        throw new Error(`NEXT_REDIRECT:${path}`);
    },
}));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/auth', () => ({ getAuthFromCookie: () => getAuth() }));
vi.mock('@/lib/api/work-proposals', () => ({ workProposalsAPI: api }));
vi.mock('@/lib/feature-flags/work-kinds', () => ({
    getDisabledWorkKinds: (...args: unknown[]) => disabledKinds(...args),
}));

import { ApiResponseError } from '@/lib/api/server-api';
import {
    buildIdeaAction,
    chooseIdeaBuildAction,
    getIdeaBuildOptionsAction,
    improveWorkWithIdeaAction,
} from './work-proposals';

const CHOICES = { kind: 'blog' as const, pluginIds: ['web-search'], targetWorkId: null };

describe('the Build dialog actions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getAuth.mockResolvedValue({ id: 'u1' });
        disabledKinds.mockResolvedValue(new Set());
        api.build.mockResolvedValue({ idea: { id: 'i1', status: 'queued' }, buildRequestId: 'g1' });
        api.recordBuildChoices.mockResolvedValue({ id: 'i1', status: 'pending' });
        api.improveWork.mockResolvedValue({ workId: 'w1' });
    });

    it('answers the options with the types this person’s flags switch off', async () => {
        api.buildOptions.mockResolvedValue({ plugins: [] });
        disabledKinds.mockResolvedValue(new Set(['app']));

        await expect(getIdeaBuildOptionsAction('i1')).resolves.toEqual({
            ok: true,
            options: { plugins: [] },
            disabledKinds: ['app'],
        });
        expect(disabledKinds).toHaveBeenCalledWith(expect.arrayContaining(['blog', 'app']), 'u1');
    });

    it('only records the choices unless the build is queued', async () => {
        await expect(chooseIdeaBuildAction('i1', CHOICES, { queue: false })).resolves.toEqual({
            ok: true,
            idea: { id: 'i1', status: 'pending' },
        });
        expect(api.recordBuildChoices).toHaveBeenCalledWith('i1', CHOICES);
        expect(api.build).not.toHaveBeenCalled();

        await expect(chooseIdeaBuildAction('i1', CHOICES, { queue: true })).resolves.toEqual({
            ok: true,
            idea: { id: 'i1', status: 'queued' },
        });
        expect(api.build).toHaveBeenCalledWith('i1', CHOICES);
    });

    it('refuses a type that is switched off, also from a hand-made request', async () => {
        disabledKinds.mockResolvedValue(new Set(['blog']));

        await expect(chooseIdeaBuildAction('i1', CHOICES, { queue: true })).resolves.toEqual({
            ok: false,
            error: 'kindUnavailable',
        });
        await expect(buildIdeaAction('i1', { kind: 'blog' })).rejects.toThrow('kindUnavailable');
        expect(api.build).not.toHaveBeenCalled();
        expect(api.recordBuildChoices).not.toHaveBeenCalled();
    });

    it('asks for no flag when a build names no type', async () => {
        await buildIdeaAction('i1');
        expect(disabledKinds).not.toHaveBeenCalled();
        expect(api.build).toHaveBeenCalledWith('i1', {});
    });

    it('answers a refusal as a value, and keeps a server fault to itself', async () => {
        const input = { targetWorkId: 'w1', pluginIds: [] };
        api.improveWork.mockRejectedValueOnce(new ApiResponseError('Already generating', 409));
        await expect(improveWorkWithIdeaAction('i1', input)).resolves.toEqual({
            ok: false,
            error: 'Already generating',
        });

        api.improveWork.mockRejectedValueOnce(new ApiResponseError('relation "x" missing', 500));
        await expect(improveWorkWithIdeaAction('i1', input)).resolves.toEqual({
            ok: false,
            error: null,
        });
        expect(revalidate).not.toHaveBeenCalled();
    });

    it('refreshes the Idea and the Work once an improvement has started', async () => {
        await expect(
            improveWorkWithIdeaAction('i1', { targetWorkId: 'w1', pluginIds: [] }),
        ).resolves.toEqual({ ok: true, workId: 'w1' });
        expect(revalidate).toHaveBeenCalledWith('/[locale]/(dashboard)/ideas/i1', 'page');
        expect(revalidate).toHaveBeenCalledWith('/[locale]/(dashboard)/works/w1', 'page');
    });

    it('sends a signed-out caller to the sign-in page', async () => {
        getAuth.mockResolvedValue(null);
        await expect(chooseIdeaBuildAction('i1', CHOICES, { queue: true })).rejects.toThrow(
            'NEXT_REDIRECT',
        );
        await expect(
            improveWorkWithIdeaAction('i1', { targetWorkId: 'w1', pluginIds: [] }),
        ).rejects.toThrow('NEXT_REDIRECT');
        expect(api.improveWork).not.toHaveBeenCalled();
    });
});
