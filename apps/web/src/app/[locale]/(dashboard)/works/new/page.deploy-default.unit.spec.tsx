import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import {
    ONBOARDING_DEFAULT_STATE,
    type OnboardingCatalogResponse,
    type OnboardingStateResponse,
} from '@ever-works/contracts/api';

/**
 * `/works/new`, the page: the deploy provider the Create-Work form starts on.
 * The form sends that provider with the new Work, so it is what the Work gets
 * unless the person picks another one. The person's onboarding answer comes
 * first (onboarding-wizard-v2 FR-11); without one the page is as it was.
 */
const { onboarding, providers, clientProps } = vi.hoisted(() => ({
    onboarding: {
        state: null as unknown,
        catalog: null as unknown,
        stateFails: false,
    },
    providers: { current: [] as unknown[] },
    clientProps: { current: null as Record<string, unknown> | null },
}));

vi.mock('next/navigation', () => ({
    redirect: (href: string) => {
        throw new Error(`NEXT_REDIRECT ${href}`);
    },
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/auth', () => ({
    getAuthFromCookie: async () => ({ id: 'user-1', username: 'me' }),
}));
vi.mock('@/lib/api', () => ({
    gitProvidersAPI: {
        list: async () => ({ providers: [] }),
        checkConnection: async () => null,
    },
    deployAPI: { getProviders: async () => ({ providers: providers.current }) },
    workAPI: { getWebsiteTemplates: async () => ({ templates: [] }) },
}));
vi.mock('@/lib/api/onboarding', () => ({
    onboardingAPI: {
        getState: async () => {
            if (onboarding.stateFails) throw new Error('API down');
            return onboarding.state;
        },
        getCatalog: async () => onboarding.catalog,
    },
}));
vi.mock('@/lib/api/work-templates.server', () => ({ fetchWorkTemplateCatalog: async () => [] }));
vi.mock('@/lib/api/work-proposals', () => ({ workProposalsAPI: { get: async () => null } }));
vi.mock('@/lib/feature-flags/work-kinds', () => ({ getDisabledWorkKinds: async () => new Set() }));
vi.mock('@/lib/works/managed-storage', () => ({
    resolveManagedStorageStatus: async () => ({ managedGitActive: false }),
}));
vi.mock('./new-work-client', () => ({
    default: (props: Record<string, unknown>) => {
        clientProps.current = props;
        return <div data-testid="new-work" />;
    },
}));

import NewWorkPage from './page';

const VERCEL = { id: 'vercel', name: 'Vercel', enabled: true, configured: false };
const K8S = { id: 'k8s', name: 'Kubernetes', enabled: true, configured: false };

/** Someone who went through the wizard and answered `choice` on the deploy step. */
function answered(choice: 'ever-works' | 'vercel' | 'k8s'): OnboardingStateResponse {
    return {
        completedAt: null,
        dismissedAt: null,
        state: { ...ONBOARDING_DEFAULT_STATE, lastStep: 6, deploy: { choice } },
    };
}

function catalog(everWorksAvailable: boolean): OnboardingCatalogResponse {
    return {
        ai: [],
        storage: [],
        db: [],
        desktop: [],
        plugins: [],
        deploy: [
            {
                choice: 'ever-works',
                title: 'Ever Works',
                description: 'Deploy to the Ever Works tenant cluster.',
                default: true,
                available: everWorksAvailable,
                badges: ['default'],
            },
        ],
    };
}

async function openCreateWork() {
    render(await NewWorkPage({ searchParams: Promise.resolve({ mode: 'manual' }) as never }));
    const props = clientProps.current ?? {};
    const offered = (props.deployProviders as Array<{ id: string }>).map((p) => p.id);
    return { startsOn: props.defaultDeployProviderId, offered };
}

beforeEach(() => {
    cleanup();
    clientProps.current = null;
    providers.current = [VERCEL, K8S];
    onboarding.state = {
        completedAt: null,
        dismissedAt: null,
        state: { ...ONBOARDING_DEFAULT_STATE },
    };
    onboarding.catalog = catalog(true);
    onboarding.stateFails = false;
});

describe('/works/new — the deploy provider the form starts on', () => {
    it('is Ever Works, offered on the page, for someone who picked it in onboarding', async () => {
        onboarding.state = answered('ever-works');
        expect(await openCreateWork()).toEqual({
            startsOn: 'ever-works',
            offered: ['ever-works', 'vercel', 'k8s'],
        });
    });

    it('is the plugin picked in onboarding, not the page’s own default', async () => {
        onboarding.state = answered('vercel');
        expect(await openCreateWork()).toEqual({ startsOn: 'vercel', offered: ['vercel', 'k8s'] });
    });

    it('is as it was for someone who never answered the wizard', async () => {
        expect(await openCreateWork()).toEqual({ startsOn: 'k8s', offered: ['vercel', 'k8s'] });
    });

    it('is as it was when the platform does not offer Ever Works', async () => {
        onboarding.state = answered('ever-works');
        onboarding.catalog = catalog(false);
        expect(await openCreateWork()).toEqual({ startsOn: 'k8s', offered: ['vercel', 'k8s'] });
    });

    it('is as it was when the onboarding state cannot be read', async () => {
        onboarding.stateFails = true;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(await openCreateWork()).toEqual({ startsOn: 'k8s', offered: ['vercel', 'k8s'] });
        warn.mockRestore();
    });
});
