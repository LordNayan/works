import { describe, expect, it } from 'vitest';
import {
    ONBOARDING_DEFAULT_STATE,
    type OnboardingCatalogResponse,
    type OnboardingDeployChoice,
    type OnboardingStateResponse,
} from '@ever-works/contracts/api';
import type { DeployProvider } from '@/lib/api/plugins-capabilities/deploy';
import {
    EVER_WORKS_DEPLOY_CHOICE,
    resolveNewWorkDeployProviders,
    savedOnboardingDeployChoice,
} from './onboarding-deploy.shared';

const VERCEL: DeployProvider = { id: 'vercel', name: 'Vercel', enabled: true, configured: true };
const K8S: DeployProvider = { id: 'k8s', name: 'Kubernetes', enabled: true, configured: false };
const CLOUDFLARE: DeployProvider = {
    id: 'cloudflare',
    name: 'Cloudflare',
    enabled: false,
    configured: false,
};
const PROVIDERS = [VERCEL, K8S, CLOUDFLARE];

/** What the page works out from the provider list alone (first configured). */
const LIST_DEFAULT = 'vercel';

/** A person who went through the wizard and answered `choice` on the deploy step. */
function answered(
    choice: OnboardingDeployChoice,
    overrides: Partial<OnboardingStateResponse['state']> = {},
): OnboardingStateResponse {
    return {
        completedAt: null,
        dismissedAt: null,
        state: { ...ONBOARDING_DEFAULT_STATE, lastStep: 6, deploy: { choice }, ...overrides },
    };
}

/** `GET /onboarding/state` for someone who never opened the wizard: the defaults. */
const NEVER_OPENED: OnboardingStateResponse = {
    completedAt: null,
    dismissedAt: null,
    state: { ...ONBOARDING_DEFAULT_STATE },
};

function catalogWithEverWorks(available: boolean): OnboardingCatalogResponse {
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
                available,
                badges: ['default'],
            },
            {
                choice: 'vercel',
                title: 'Vercel',
                description: 'Deploy to your own Vercel team.',
                default: false,
                available: true,
                badges: [],
                pluginId: 'vercel',
            },
        ],
    };
}

function resolve(
    onboardingState: OnboardingStateResponse | null,
    onboardingCatalog: OnboardingCatalogResponse | null = catalogWithEverWorks(true),
    providers: DeployProvider[] = PROVIDERS,
) {
    return resolveNewWorkDeployProviders({
        providers,
        fallbackProviderId: LIST_DEFAULT,
        onboardingState,
        onboardingCatalog,
    });
}

describe('savedOnboardingDeployChoice', () => {
    it('reads the deploy answer of someone who went through the wizard', () => {
        expect(savedOnboardingDeployChoice(answered('k8s'))).toBe('k8s');
        expect(savedOnboardingDeployChoice(answered('ever-works'))).toBe('ever-works');
    });

    it('has no answer for someone who never left the welcome step', () => {
        expect(savedOnboardingDeployChoice(NEVER_OPENED)).toBeNull();
    });

    it('has no answer when the deploy step was skipped', () => {
        const skipped = answered('ever-works', { skippedSteps: ['deploy-choice'] });
        expect(savedOnboardingDeployChoice(skipped)).toBeNull();
    });

    it('has no answer when the state could not be read', () => {
        expect(savedOnboardingDeployChoice(null)).toBeNull();
        expect(savedOnboardingDeployChoice(undefined)).toBeNull();
    });
});

describe('resolveNewWorkDeployProviders', () => {
    it('starts on Ever Works, added to the list, for someone who picked it', () => {
        const result = resolve(answered('ever-works'));
        expect(result.defaultProviderId).toBe(EVER_WORKS_DEPLOY_CHOICE);
        expect(result.providers.map((provider) => provider.id)).toEqual([
            'ever-works',
            'vercel',
            'k8s',
            'cloudflare',
        ]);
        expect(result.providers[0]).toMatchObject({
            name: 'Ever Works',
            enabled: true,
            configured: true,
        });
    });

    it('starts on the picked plugin over the first configured one', () => {
        const result = resolve(answered('k8s'));
        expect(result.defaultProviderId).toBe('k8s');
        expect(result.providers).toBe(PROVIDERS);
    });

    it('keeps the list default when the platform does not offer Ever Works', () => {
        expect(resolve(answered('ever-works'), catalogWithEverWorks(false))).toEqual({
            providers: PROVIDERS,
            defaultProviderId: LIST_DEFAULT,
        });
        expect(resolve(answered('ever-works'), null)).toEqual({
            providers: PROVIDERS,
            defaultProviderId: LIST_DEFAULT,
        });
    });

    it('keeps the list default when the picked plugin is not loaded or not listed', () => {
        const withoutVercel = [K8S, CLOUDFLARE];
        expect(resolve(answered('vercel'), null, withoutVercel)).toEqual({
            providers: withoutVercel,
            defaultProviderId: LIST_DEFAULT,
        });
        const vercelOff = [{ ...VERCEL, enabled: false }, K8S];
        expect(resolve(answered('vercel'), null, vercelOff)).toEqual({
            providers: vercelOff,
            defaultProviderId: LIST_DEFAULT,
        });
    });

    it('selects Ever Works without adding it twice when the list already has it', () => {
        const managed: DeployProvider = { id: 'ever-works', name: 'Ever Works', enabled: true };
        const listed = [VERCEL, managed];
        expect(resolve(answered('ever-works'), null, listed)).toEqual({
            providers: listed,
            defaultProviderId: 'ever-works',
        });
    });

    it('keeps the list and its default without an answer on record', () => {
        expect(resolve(NEVER_OPENED)).toEqual({
            providers: PROVIDERS,
            defaultProviderId: LIST_DEFAULT,
        });
        expect(resolve(null)).toEqual({ providers: PROVIDERS, defaultProviderId: LIST_DEFAULT });
    });
});
