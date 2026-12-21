import type {
    OnboardingCatalogResponse,
    OnboardingDeployChoice,
    OnboardingStateResponse,
} from '@ever-works/contracts/api';
import type { DeployProvider } from '@/lib/api/plugins-capabilities/deploy';

/**
 * The onboarding answer for the platform-managed deploy. No deploy plugin has
 * this id (`GET /api/deploy/providers` lists plugin ids), and it is not the
 * `k8s` plugin either: a `k8s` Work deploys with the person's own cluster
 * settings, an `ever-works` Work with the platform's.
 */
export const EVER_WORKS_DEPLOY_CHOICE: OnboardingDeployChoice = 'ever-works';

const DEPLOY_CHOICE_STEP_ID = 'deploy-choice';

export interface NewWorkDeployProviders {
    readonly providers: DeployProvider[];
    readonly defaultProviderId: string | null;
}

export interface NewWorkDeployInput {
    readonly providers: DeployProvider[];
    /** The default worked out from the provider list alone. */
    readonly fallbackProviderId: string | null;
    readonly onboardingState: OnboardingStateResponse | null | undefined;
    readonly onboardingCatalog: OnboardingCatalogResponse | null | undefined;
}

/**
 * The deploy answer the person gave in the onboarding wizard, or null when
 * none is on record.
 *
 * `GET /onboarding/state` answers the wizard's defaults to someone who never
 * opened it. The wizard saves nothing until its first change, leaving the
 * welcome step, which is also when the API starts applying the saved answers
 * to a Work created without a provider. A skipped deploy step is no answer.
 */
export function savedOnboardingDeployChoice(
    onboardingState: OnboardingStateResponse | null | undefined,
): OnboardingDeployChoice | null {
    const state = onboardingState?.state;
    if (!state) {
        return null;
    }
    const wizardSaved = state.lastStep > 0;
    const deployStepSkipped = state.skippedSteps.includes(DEPLOY_CHOICE_STEP_ID);
    if (!wizardSaved || deployStepSkipped) {
        return null;
    }
    return state.deploy?.choice ?? null;
}

function everWorksDeployProvider(
    catalog: OnboardingCatalogResponse | null | undefined,
): DeployProvider | null {
    const card = catalog?.deploy?.find((entry) => entry.choice === EVER_WORKS_DEPLOY_CHOICE);
    if (card?.available !== true) {
        return null;
    }
    return {
        id: EVER_WORKS_DEPLOY_CHOICE,
        name: card.title,
        enabled: true,
        configured: true,
        icon: { type: 'lucide', value: 'globe2' },
    };
}

/**
 * The deploy providers the Create-Work page offers, and the one it starts on.
 *
 * The saved onboarding answer comes first (onboarding-wizard-v2 FR-11), as it
 * does on the API for a Work created without a provider: the page always sends
 * the one it shows, so a default picked here replaced the answer. The managed
 * "Ever Works" deploy is offered only to someone who picked it, and only while
 * the platform offers it. Without a usable answer the list and the default
 * stay as they were.
 */
export function resolveNewWorkDeployProviders(input: NewWorkDeployInput): NewWorkDeployProviders {
    const unchanged: NewWorkDeployProviders = {
        providers: input.providers,
        defaultProviderId: input.fallbackProviderId,
    };
    const choice = savedOnboardingDeployChoice(input.onboardingState);
    if (!choice) {
        return unchanged;
    }

    const listed = input.providers.find((provider) => provider.id === choice);
    if (listed) {
        if (!listed.enabled) {
            return unchanged;
        }
        return { providers: input.providers, defaultProviderId: listed.id };
    }
    if (choice !== EVER_WORKS_DEPLOY_CHOICE) {
        return unchanged;
    }

    const managed = everWorksDeployProvider(input.onboardingCatalog);
    if (!managed) {
        return unchanged;
    }
    return { providers: [managed, ...input.providers], defaultProviderId: managed.id };
}
