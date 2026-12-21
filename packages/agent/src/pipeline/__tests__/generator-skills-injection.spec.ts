import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Logger } from '@nestjs/common';

import { StepPipelineExecutorService } from '../step-pipeline-executor.service';
import { PipelineBuilderService } from '../pipeline-builder.service';
import { PipelineFacadeService } from '../pipeline-facade.service';
import { PluginRegistryService } from '../../plugins/services/plugin-registry.service';
import { PluginSettingsService } from '../../plugins/services/plugin-settings.service';
import { PluginContextFactoryService } from '../../plugins/services/plugin-context-factory.service';
import { GeneratorSkillsService } from '../../skills/generator-skills.service';
import { MockPipelinePlugin, createLinearChain } from './mock-pipeline-plugin';

import type {
    ExistingItems,
    GenerationRequest,
    IAiFacade,
    IBuiltInStepExecutor,
    IPipelineContext,
    SchemaType,
    StepExecutionContext,
    WorkReference,
} from '@ever-works/plugin';

/**
 * Skills feature: a Work generation run applies the skills bound for the
 * generator. Drives a real `StepPipelineExecutorService` through two steps
 * that each send one `askJson` instruction, and records what reaches the
 * AI facade the pipeline facade bound for the run.
 */

jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);

const WORK: WorkReference = {
    id: 'work-coffee',
    name: 'Coffee gear',
    slug: 'coffee-gear',
    user: { id: 'user-marie' },
};
const REQUEST: GenerationRequest = { prompt: 'Hand grinders under $100', config: {} };
const EXISTING: ExistingItems = { items: [], categories: [], tags: [] };
const STEP_IDS = ['first-step', 'second-step'];
const TEMPLATE = 'List items about {topic}. Return JSON.';
const OPTIONS = { temperature: 0.3, variables: { topic: 'hand grinders' } };
const SKILLS_BLOCK =
    '## Skills\n\n<skill slug="house-style" priority="10">\nTwo sentences.\n</skill>';
const SCHEMA: SchemaType<{ items: string[] }> = {
    parse: (data: unknown) => data as { items: string[] },
    safeParse: (data: unknown) => ({ success: true, data: data as { items: string[] } }),
};

interface Harness {
    service: StepPipelineExecutorService;
    plugin: MockPipelinePlugin;
    boundAskJson: jest.Mock;
    boundFacades: IAiFacade[];
    stepContexts: StepExecutionContext[];
}

async function buildHarness(generatorSkills?: {
    resolveForGeneration: jest.Mock;
}): Promise<Harness> {
    const boundAskJson = jest.fn().mockResolvedValue({ result: { items: [] } });
    const boundFacades: IAiFacade[] = [];
    const stepContexts: StepExecutionContext[] = [];

    const facadeServiceStub = {
        createStepExecutionContext: jest.fn().mockImplementation((work: WorkReference) => {
            const aiFacade = { askJson: boundAskJson } as unknown as IAiFacade;
            boundFacades.push(aiFacade);
            return { aiFacade, work, user: work.user } as unknown as StepExecutionContext;
        }),
    };

    const providers: Array<{ provide: unknown; useValue: unknown }> = [
        { provide: EventEmitter2, useValue: { emit: jest.fn(), on: jest.fn(), off: jest.fn() } },
        { provide: CACHE_MANAGER, useValue: { get: jest.fn(), set: jest.fn(), del: jest.fn() } },
        { provide: PipelineFacadeService, useValue: facadeServiceStub },
        {
            provide: PluginSettingsService,
            useValue: { getSettings: jest.fn().mockResolvedValue({}) },
        },
        {
            provide: PluginContextFactoryService,
            useValue: { addLogInterceptor: jest.fn().mockReturnValue(() => undefined) },
        },
    ];
    if (generatorSkills) {
        providers.push({ provide: GeneratorSkillsService, useValue: generatorSkills });
    }

    const module: TestingModule = await Test.createTestingModule({
        providers: [
            StepPipelineExecutorService,
            PipelineBuilderService,
            MockPipelinePlugin,
            PluginRegistryService,
            ...(providers as never[]),
        ],
    }).compile();

    const service = module.get(StepPipelineExecutorService);
    const plugin = module.get(MockPipelinePlugin);
    const registry = module.get(PluginRegistryService);

    plugin.setSteps(createLinearChain(STEP_IDS));
    registry.register(plugin, {
        id: 'standard-pipeline',
        name: 'Standard Pipeline',
        version: '1.0.0',
        description: 'Mock pipeline for generator skills tests',
        category: 'pipeline',
        capabilities: ['pipeline'],
    });
    registry.updateState('standard-pipeline', 'loaded');

    for (const stepId of STEP_IDS) {
        const askingStep: IBuiltInStepExecutor = {
            name: stepId,
            run: async (ctx: IPipelineContext, execContext: StepExecutionContext) => {
                stepContexts.push(execContext);
                await execContext.aiFacade.askJson(TEMPLATE, SCHEMA, OPTIONS, {
                    userId: 'user-marie',
                    workId: WORK.id,
                });
                return ctx;
            },
        };
        plugin.registerStepExecutor(stepId, askingStep);
    }

    return { service, plugin, boundAskJson, boundFacades, stepContexts };
}

describe('Generator skills reach the AI instructions of a Work generation run', () => {
    it('appends the run user’s skills to every step’s instruction, resolved once per run', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(SKILLS_BLOCK);
        const harness = await buildHarness({ resolveForGeneration });

        await harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING);

        expect(resolveForGeneration).toHaveBeenCalledTimes(1);
        expect(resolveForGeneration).toHaveBeenCalledWith('user-marie', 'work-coffee');
        expect(harness.boundAskJson).toHaveBeenCalledTimes(2);
        for (const call of harness.boundAskJson.mock.calls) {
            expect(call[0]).toBe(`List items about hand grinders. Return JSON.\n\n${SKILLS_BLOCK}`);
            expect(call[2]).toEqual({ temperature: 0.3 });
        }
    });

    it('sends byte-identical instructions and the bound facade itself when no skill is bound', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(undefined);
        const harness = await buildHarness({ resolveForGeneration });

        await harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING);

        expect(harness.boundAskJson).toHaveBeenCalledTimes(2);
        for (const call of harness.boundAskJson.mock.calls) {
            expect(call[0]).toBe(TEMPLATE);
            expect(call[2]).toBe(OPTIONS);
        }
        expect(harness.stepContexts.map((ctx) => ctx.aiFacade)).toEqual(harness.boundFacades);
        expect(harness.stepContexts[0].aiFacade).toBe(harness.boundFacades[0]);
    });

    it('runs exactly as before when the skills resolver is not wired', async () => {
        const harness = await buildHarness(undefined);

        await harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING);

        for (const call of harness.boundAskJson.mock.calls) {
            expect(call[0]).toBe(TEMPLATE);
            expect(call[2]).toBe(OPTIONS);
        }
        expect(harness.stepContexts[0].aiFacade).toBe(harness.boundFacades[0]);
    });

    it('keeps generating, without skills, when the resolver fails', async () => {
        const resolveForGeneration = jest.fn().mockRejectedValue(new Error('database down'));
        const harness = await buildHarness({ resolveForGeneration });

        await expect(
            harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING),
        ).resolves.toMatchObject({ success: expect.any(Boolean) });

        expect(harness.boundAskJson).toHaveBeenCalledTimes(2);
        expect(harness.boundAskJson.mock.calls[0][0]).toBe(TEMPLATE);
    });

    it('applies the skills on the resume path too', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(SKILLS_BLOCK);
        const harness = await buildHarness({ resolveForGeneration });
        const context = harness.plugin.createContext(WORK, REQUEST, EXISTING);

        await harness.service.executeWithContext(harness.plugin, context, {
            skipSteps: ['first-step'],
        });

        expect(resolveForGeneration).toHaveBeenCalledWith('user-marie', 'work-coffee');
        expect(harness.boundAskJson).toHaveBeenCalledTimes(1);
        expect(harness.boundAskJson.mock.calls[0][0]).toContain(SKILLS_BLOCK);
    });

    it('resolves nothing for a run without a user', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(SKILLS_BLOCK);
        const harness = await buildHarness({ resolveForGeneration });
        const context = harness.plugin.createContext(
            { ...WORK, user: undefined },
            REQUEST,
            EXISTING,
        );

        await harness.service.executeWithContext(harness.plugin, context);

        expect(resolveForGeneration).not.toHaveBeenCalled();
    });
});
