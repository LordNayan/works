import { describe, it, expect } from 'vitest';
import { TriggerPipelineModule } from '../trigger-pipeline.module';
import { TriggerInternalModule } from '../trigger-internal.module';

/**
 * Skills feature: the step executor this module provides takes the skills resolver
 * `@Optional()`, so a missing import would not fail the boot: every generation the
 * worker runs would quietly skip the skills bound for the generator. The proxy lives in
 * `TriggerInternalModule`, which must therefore be imported here.
 */
describe('TriggerPipelineModule', () => {
    it('imports TriggerInternalModule, where the generator skills proxy is provided', () => {
        const imports = (Reflect.getMetadata('imports', TriggerPipelineModule) as unknown[]) ?? [];

        expect(imports).toContain(TriggerInternalModule);
    });
});
