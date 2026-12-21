import { Module } from '@nestjs/common';
import {
    PipelineBuilderService,
    StepPipelineExecutorService,
    FullPipelineExecutorService,
    PipelineOrchestratorService,
    PipelineFacadeService,
} from '@ever-works/agent/pipeline';
import { TriggerFacadesModule } from './trigger-facades.module';
import { TriggerInternalModule } from './trigger-internal.module';

const PROVIDERS = [
    PipelineBuilderService,
    StepPipelineExecutorService,
    FullPipelineExecutorService,
    PipelineOrchestratorService,
    PipelineFacadeService,
];

/**
 * Pipeline module for Trigger.dev context.
 *
 * Provides pipeline services without importing DatabaseModule.
 * Uses TriggerFacadesModule instead of FacadesModule.
 *
 * EventEmitterModule is already registered by TriggerPluginsModule.
 *
 * TriggerInternalModule brings the `GeneratorSkillsService` proxy into scope
 * for the step executor's `@Optional()` injection: without it a generation
 * this worker runs would silently skip the skills bound for the generator.
 */
@Module({
    imports: [TriggerFacadesModule, TriggerInternalModule],
    providers: PROVIDERS,
    exports: PROVIDERS,
})
export class TriggerPipelineModule {}
