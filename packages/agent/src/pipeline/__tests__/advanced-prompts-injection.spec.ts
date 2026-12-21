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
import { GenerationAdvancedPromptsService } from '../../services/generation-advanced-prompts.service';
import { MockPipelinePlugin, createLinearChain } from './mock-pipeline-plugin';

import type {
    AdvancedPromptsContext,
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
 * Advanced prompts feature: a Work's saved custom prompts reach the steps of
 * its generation run again. Drives a real `StepPipelineExecutorService`
 * through two steps that build their instruction the way the standard
 * pipeline's steps do: the step template, then the Work's custom prompt for
 * that step when the context carries one.
 */

jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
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
const SAVED: AdvancedPromptsContext = {
    itemGeneration: 'Name the origin of each coffee.',
    searchQuery: null,
};
const SCHEMA: SchemaType<{ items: string[] }> = {
    parse: (data: unknown) => data as { items: string[] },
    safeParse: (data: unknown) => ({ success: true, data: data as { items: string[] } }),
};

/** What a standard-pipeline step does with its custom prompt (`appendCustomPrompt`). */
function stepInstruction(context: IPipelineContext): string {
    const customPrompt = context.advancedPrompts?.itemGeneration;
    if (!customPrompt) return TEMPLATE;
    return `${TEMPLATE}\n\n${customPrompt}`;
}

interface Harness {
    service: StepPipelineExecutorService;
    plugin: MockPipelinePlugin;
    askJson: jest.Mock;
    seenPrompts: Array<AdvancedPromptsContext | null | undefined>;
    seenHasKey: boolean[];
}

async function buildHarness(advancedPrompts?: {
    resolveForGeneration: jest.Mock;
}): Promise<Harness> {
    const askJson = jest.fn().mockResolvedValue({ result: { items: [] } });
    const seenPrompts: Array<AdvancedPromptsContext | null | undefined> = [];
    const seenHasKey: boolean[] = [];

    const providers: Array<{ provide: unknown; useValue: unknown }> = [
        { provide: EventEmitter2, useValue: { emit: jest.fn(), on: jest.fn(), off: jest.fn() } },
        { provide: CACHE_MANAGER, useValue: { get: jest.fn(), set: jest.fn(), del: jest.fn() } },
        {
            provide: PipelineFacadeService,
            useValue: {
                createStepExecutionContext: jest.fn().mockImplementation((work: WorkReference) => {
                    const aiFacade = { askJson } as unknown as IAiFacade;
                    return { aiFacade, work, user: work.user } as unknown as StepExecutionContext;
                }),
            },
        },
        {
            provide: PluginSettingsService,
            useValue: { getSettings: jest.fn().mockResolvedValue({}) },
        },
        {
            provide: PluginContextFactoryService,
            useValue: { addLogInterceptor: jest.fn().mockReturnValue(() => undefined) },
        },
    ];
    if (advancedPrompts) {
        providers.push({ provide: GenerationAdvancedPromptsService, useValue: advancedPrompts });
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
        description: 'Mock pipeline for advanced prompts tests',
        category: 'pipeline',
        capabilities: ['pipeline'],
    });
    registry.updateState('standard-pipeline', 'loaded');

    for (const stepId of STEP_IDS) {
        const askingStep: IBuiltInStepExecutor = {
            name: stepId,
            run: async (ctx: IPipelineContext, execContext: StepExecutionContext) => {
                seenPrompts.push(ctx.advancedPrompts);
                seenHasKey.push(Object.prototype.hasOwnProperty.call(ctx, 'advancedPrompts'));
                await execContext.aiFacade.askJson(stepInstruction(ctx), SCHEMA, OPTIONS, {
                    userId: 'user-marie',
                    workId: WORK.id,
                });
                return ctx;
            },
        };
        plugin.registerStepExecutor(stepId, askingStep);
    }

    return { service, plugin, askJson, seenPrompts, seenHasKey };
}

describe('A Work’s advanced prompts reach the steps of its generation run', () => {
    beforeEach(() => warnSpy.mockClear());

    it('gives a fresh run the saved prompts, looked up once for the run’s own Work', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(SAVED);
        const harness = await buildHarness({ resolveForGeneration });

        await harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING);

        expect(resolveForGeneration).toHaveBeenCalledTimes(1);
        expect(resolveForGeneration).toHaveBeenCalledWith('work-coffee');
        expect(harness.seenPrompts).toEqual([SAVED, SAVED]);
        for (const call of harness.askJson.mock.calls) {
            expect(call[0]).toBe(`${TEMPLATE}\n\nName the origin of each coffee.`);
        }
    });

    it('gives a resumed run the saved prompts', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(SAVED);
        const harness = await buildHarness({ resolveForGeneration });
        const context = harness.plugin.createContext(WORK, REQUEST, EXISTING);

        await harness.service.executeWithContext(harness.plugin, context, {
            skipSteps: ['first-step'],
        });

        expect(resolveForGeneration).toHaveBeenCalledWith('work-coffee');
        expect(harness.seenPrompts).toEqual([SAVED]);
        expect(harness.askJson.mock.calls[0][0]).toBe(
            `${TEMPLATE}\n\nName the origin of each coffee.`,
        );
    });

    it('gives a resumed run the prompts saved now, over the copy in its checkpoint', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(SAVED);
        const harness = await buildHarness({ resolveForGeneration });
        const context = harness.plugin.createContext(WORK, REQUEST, EXISTING);
        context.advancedPrompts = { itemGeneration: 'An old prompt.' };

        await harness.service.executeWithContext(harness.plugin, context, {
            skipSteps: ['first-step'],
        });

        expect(harness.seenPrompts).toEqual([SAVED]);
    });

    it('drops a checkpoint’s prompts when the Work has none saved any more', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(null);
        const harness = await buildHarness({ resolveForGeneration });
        const context = harness.plugin.createContext(WORK, REQUEST, EXISTING);
        context.advancedPrompts = { itemGeneration: 'A prompt removed since.' };

        await harness.service.executeWithContext(harness.plugin, context, {
            skipSteps: ['first-step'],
        });

        expect(harness.seenPrompts).toEqual([null]);
        expect(harness.askJson.mock.calls[0][0]).toBe(TEMPLATE);
    });

    it('leaves every step’s instruction and the context unchanged when the Work has none saved', async () => {
        const resolveForGeneration = jest.fn().mockResolvedValue(null);
        const harness = await buildHarness({ resolveForGeneration });

        await harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING);

        expect(resolveForGeneration).toHaveBeenCalledWith('work-coffee');
        expect(harness.seenHasKey).toEqual([false, false]);
        expect(harness.askJson).toHaveBeenCalledTimes(2);
        for (const call of harness.askJson.mock.calls) {
            expect(call[0]).toBe(TEMPLATE);
            expect(call[2]).toBe(OPTIONS);
        }
    });

    it('runs exactly as before when the lookup is not wired', async () => {
        const harness = await buildHarness(undefined);

        await harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING);

        expect(harness.seenHasKey).toEqual([false, false]);
        expect(harness.askJson.mock.calls[0][0]).toBe(TEMPLATE);
    });

    it('logs a warning and keeps generating, without the prompts, when the lookup fails', async () => {
        const resolveForGeneration = jest.fn().mockRejectedValue(new Error('database down'));
        const harness = await buildHarness({ resolveForGeneration });

        await expect(
            harness.service.execute(harness.plugin, WORK, REQUEST, EXISTING),
        ).resolves.toMatchObject({ success: true });

        expect(harness.askJson).toHaveBeenCalledTimes(2);
        expect(harness.askJson.mock.calls[0][0]).toBe(TEMPLATE);
        expect(harness.seenHasKey).toEqual([false, false]);
        const warnings = warnSpy.mock.calls.map((call) => String(call[0]));
        expect(warnings).toContain(
            'Advanced prompts lookup failed for work=work-coffee: database down. Continuing without advanced prompts.',
        );
    });

    it('logs a warning and resumes without the checkpoint’s prompts when the lookup fails', async () => {
        const resolveForGeneration = jest.fn().mockRejectedValue(new Error('database down'));
        const harness = await buildHarness({ resolveForGeneration });
        const context = harness.plugin.createContext(WORK, REQUEST, EXISTING);
        context.advancedPrompts = { itemGeneration: 'An old prompt.' };

        await harness.service.executeWithContext(harness.plugin, context, {
            skipSteps: ['first-step'],
        });

        expect(harness.seenPrompts).toEqual([null]);
        expect(warnSpy).toHaveBeenCalled();
    });
});
