import { describe, it, expect } from 'vitest';
import { GitFacadeService } from '@ever-works/agent/facades';
import { ServiceGitHubAppTokenService } from '@ever-works/agent/ever-works-providers';
import { TriggerFacadesModule } from '../trigger-facades.module';

/**
 * Most of the platform's repository work runs in the workers. `GitFacadeService` takes the service
 * GitHub App optionally, so a worker that does not provide it would keep spending the personal
 * token's calls without any error.
 */
describe('TriggerFacadesModule: service GitHub App', () => {
    it('provides the platform token beside GitFacadeService', () => {
        const providers = Reflect.getMetadata('providers', TriggerFacadesModule) as unknown[];

        expect(providers).toContain(GitFacadeService);
        expect(providers).toContain(ServiceGitHubAppTokenService);
    });
});
