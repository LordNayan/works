import 'server-only';

import { onboardingAPI } from '@/lib/api/onboarding';
import type { DeployProvider } from '@/lib/api/plugins-capabilities/deploy';
import {
    resolveNewWorkDeployProviders,
    type NewWorkDeployProviders,
} from './onboarding-deploy.shared';

function settledValue<T>(result: PromiseSettledResult<T>, source: string): T | null {
    if (result.status === 'fulfilled') {
        return result.value;
    }
    console.warn(`Failed to read ${source} for the new Work deploy default:`, result.reason);
    return null;
}

/**
 * {@link resolveNewWorkDeployProviders} for the current request's user: reads
 * their onboarding state and the onboarding catalog. A failed read leaves the
 * list and its default as they are.
 */
export async function resolveNewWorkDeployDefault(
    providers: DeployProvider[],
    fallbackProviderId: string | null,
): Promise<NewWorkDeployProviders> {
    const [stateResult, catalogResult] = await Promise.allSettled([
        onboardingAPI.getState(),
        onboardingAPI.getCatalog(),
    ]);

    return resolveNewWorkDeployProviders({
        providers,
        fallbackProviderId,
        onboardingState: settledValue(stateResult, 'the onboarding state'),
        onboardingCatalog: settledValue(catalogResult, 'the onboarding catalog'),
    });
}
