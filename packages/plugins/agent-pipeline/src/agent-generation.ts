import { streamText, stepCountIs, ToolSet } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type {
	PluginContext,
	PluginLogger,
	PipelineExecutionOptions,
	PipelineProgressCallback,
	WorkReference,
	GenerationRequest,
	ExistingItems,
	FacadeOptions,
	ReferenceEntry
} from '@ever-works/plugin';
import { getDefaultReferenceTtlDays, substituteVariables } from '@ever-works/plugin';
import type { TokenUsageBreakdown } from './types.js';
import {
	AGENT_PIPELINE_STEP_IDS,
	DEFAULT_MAX_STEPS,
	DEFAULT_CONTEXT_BUDGET_RATIO,
	TokenUsageAccumulator
} from './types.js';
import { DEFAULT_MAX_PAGES_TO_PROCESS } from './form-schema.js';
import {
	buildParentSystemPromptVariables,
	buildParentUserPromptVariables,
	DEFAULT_PARENT_SYSTEM_PROMPT,
	DEFAULT_PARENT_USER_PROMPT
} from './prompt/system-prompt.js';
import { PROMPT_KEYS } from './prompt-keys.js';
import { createParentTools } from './tools/parent-tools.js';
import { resolveSettings } from './utils/pipeline-helpers.js';
import { collectProcessUrlFailures } from './utils/generation-results.js';
import { createToolCallRepairFn, withToolCallingRetry } from './utils/tool-call-resilience.js';
import { createPrepareStep } from './utils/context-compaction.js';
import { getExecutionModelNames, wrapReasoningFilteredModel } from './utils/model-wrapper.js';
import { consumeStreamWithLogging } from './utils/stream-text-logging.js';

export function emitLog(
	onLogEntry: PipelineExecutionOptions['onLogEntry'],
	event: 'step_started' | 'step_completed' | 'step_failed' | 'step_skipped' | 'message',
	message: string,
	stepIndex?: number,
	level: 'info' | 'warn' | 'error' | 'debug' = 'info'
): void {
	onLogEntry?.({
		timestamp: new Date().toISOString(),
		level,
		source: 'pipeline',
		event,
		message,
		stepIndex: stepIndex ?? null,
		stepName: null,
		durationMs: null
	});
}

type GenerationOptions = {
	providerConfig: Awaited<
		ReturnType<NonNullable<PipelineExecutionOptions['execContext']>['aiFacade']['getProviderConfig']>
	>;
	workspacePath: string;
	execContext: NonNullable<PipelineExecutionOptions['execContext']>;
	facadeOptions: FacadeOptions;
	work: WorkReference;
	request: GenerationRequest;
	existing: ExistingItems;
	onProgress: PipelineProgressCallback | undefined;
	signal: AbortSignal;
	logger: PluginLogger;
	tokenAccumulator: TokenUsageAccumulator;
	onLogEntry: PipelineExecutionOptions['onLogEntry'] | undefined;
	processedReferences: ReferenceEntry[];
};

async function resolveModels({ providerConfig, logger, onLogEntry, execContext, facadeOptions }: GenerationOptions) {
	// Two-model resolution: parent (orchestrator) and worker (extraction)
	const { parentModelName, workerModelName } = getExecutionModelNames(providerConfig);

	if (!parentModelName || !workerModelName) {
		throw new Error('AI model configuration error: both parent and worker models required');
	}

	logger.log(
		`Using AI provider "${providerConfig.providerName}" — ` +
			`parent: "${parentModelName}", worker: "${workerModelName}"`
	);
	emitLog(
		onLogEntry,
		'message',
		`AI provider: ${providerConfig.providerName} (parent: ${parentModelName}, worker: ${workerModelName})`,
		1
	);

	const provider = createOpenAICompatible({
		name: providerConfig.providerId,
		baseURL: providerConfig.baseUrl!,
		apiKey: providerConfig.apiKey!,
		// A provider reachable only through its own transport (local AI on the
		// owner's computers): every request goes through it, never to baseURL.
		...(providerConfig.fetch ? { fetch: providerConfig.fetch } : {})
	});

	const wrapModel = (name: string) => {
		return wrapReasoningFilteredModel(provider(name));
	};

	const parentModel = wrapModel(parentModelName);
	const workerModel = wrapModel(workerModelName);

	// Resolve context windows — reuse result when both models are the same
	const parentMaxContextTokens = await execContext.aiFacade.resolveModelContextLength(parentModelName, facadeOptions);
	const workerMaxContextTokens =
		parentModelName === workerModelName
			? parentMaxContextTokens
			: await execContext.aiFacade.resolveModelContextLength(workerModelName, facadeOptions);

	logger.log(`Context windows — parent: ${parentMaxContextTokens} tokens, worker: ${workerMaxContextTokens} tokens`);

	return { parentModelName, parentModel, workerModel, parentMaxContextTokens, workerMaxContextTokens };
}

async function resolvePrompts(
	{ work, request, existing, execContext, facadeOptions }: GenerationOptions,
	getContext: () => PluginContext | null
) {
	const promptOptions = { work, request, existing };
	const promptFacade = execContext.promptFacade;

	const sysTemplate = (
		promptFacade
			? await promptFacade.getPrompt(PROMPT_KEYS.PARENT_SYSTEM, DEFAULT_PARENT_SYSTEM_PROMPT, facadeOptions)
			: DEFAULT_PARENT_SYSTEM_PROMPT
	) as typeof DEFAULT_PARENT_SYSTEM_PROMPT;
	const systemPrompt = substituteVariables(sysTemplate, buildParentSystemPromptVariables(promptOptions));

	// Security: the system prompt embeds tenant-supplied work.name/work.description/
	// request.prompt and may carry business-sensitive or personal data. Log at debug
	// (not info) so it stays out of default-level, cross-tenant log aggregation.
	getContext()?.logger.debug('[System Prompt] ' + systemPrompt);

	const userTemplate = (
		promptFacade
			? await promptFacade.getPrompt(PROMPT_KEYS.PARENT_USER, DEFAULT_PARENT_USER_PROMPT, facadeOptions)
			: DEFAULT_PARENT_USER_PROMPT
	) as typeof DEFAULT_PARENT_USER_PROMPT;
	const userPrompt = substituteVariables(userTemplate, buildParentUserPromptVariables(promptOptions));

	// Security: the user prompt embeds tenant-supplied work.name/work.description/
	// request.prompt and may carry business-sensitive or personal data. Log at debug
	// (not info) so it stays out of default-level, cross-tenant log aggregation.
	getContext()?.logger.debug('[User Prompt] ' + userPrompt);

	const settings = await resolveSettings(getContext(), facadeOptions.userId, work.id);
	const maxSteps = (settings.maxSteps as number) || DEFAULT_MAX_STEPS;

	return { systemPrompt, userPrompt, maxSteps };
}

function appendUrlWarnings(steps: unknown[], warnings: string[]) {
	const processUrlFailures = collectProcessUrlFailures(steps);
	if (processUrlFailures.failedUrls > 0) {
		const samples =
			processUrlFailures.sampleErrors.length > 0 ? ` Errors: ${processUrlFailures.sampleErrors.join('; ')}` : '';
		const causes =
			processUrlFailures.failureCauses.length > 0
				? ` Causes: ${processUrlFailures.failureCauses.join(', ')}.`
				: '';

		if (processUrlFailures.failedUrls === processUrlFailures.totalUrls) {
			warnings.push(
				`URL processing had failures (${processUrlFailures.failedUrls}/${processUrlFailures.totalUrls} URLs failed). ` +
					'Some relevant items may be missing.' +
					causes +
					samples
			);
		}
	}
}

function resolveLimits(request: GenerationRequest) {
	const maxPagesToProcess = ((request.config || {}).max_pages_to_process as number) || DEFAULT_MAX_PAGES_TO_PROCESS;
	const referenceTtlDays = ((request.config || {}).references_ttl_days as number) || getDefaultReferenceTtlDays();

	return { maxPagesToProcess, referenceTtlDays };
}

export function createAgentGeneration(getContext: () => PluginContext | null) {
	return async function runAgentGeneration(
		options: GenerationOptions
	): Promise<{ warnings: string[]; tokenUsage: TokenUsageBreakdown }> {
		const {
			providerConfig,
			workspacePath,
			execContext,
			facadeOptions,
			work,
			request,
			existing,
			onProgress,
			signal,
			logger,
			tokenAccumulator,
			onLogEntry,
			processedReferences
		} = options;
		const { parentModelName, parentModel, workerModel, parentMaxContextTokens, workerMaxContextTokens } =
			await resolveModels(options);
		const workContext = {
			workName: work.name,
			workDescription: work.description,
			requestPrompt: request.prompt
		};

		const { maxPagesToProcess, referenceTtlDays } = resolveLimits(request);
		const { tools, breaker } = createParentTools({
			workspacePath,
			facades: {
				searchFacade: execContext.searchFacade,
				contentExtractorFacade: execContext.contentExtractorFacade
			},
			facadeOptions,
			workerModel,
			workerMaxContextTokens,
			parentModel,
			parentMaxContextTokens,
			workContext,
			existing,
			onProgress,
			totalSteps: AGENT_PIPELINE_STEP_IDS.length,
			logger,
			maxPagesToProcess,
			tokenAccumulator,
			signal,
			promptFacade: execContext.promptFacade,
			onLogEntry,
			referenceTtlDays,
			onReferenceProcessed: (reference) => {
				processedReferences.push(reference);
			},
			// EW-641 Phase 2/d row 36c — opt-in KB tool registration.
			// When the agent's `KbToolsFacadeAdapter` is wired (KB module
			// present), `execContext.kbTools` is the IKbToolsFacade
			// instance. `createParentTools` spreads `createKbTools(...)`
			// into the tools map; otherwise the agent runs without
			// kb_* tools (pre-row-36c behavior). `generatedByAgentRunId`
			// stays unset until a follow-up wires the run id through —
			// `GenerationRequest` doesn't carry one today.
			kbTools: execContext.kbTools
		});

		const { systemPrompt, userPrompt, maxSteps } = await resolvePrompts(options, getContext);
		const repairToolCall = createToolCallRepairFn(parentModel, logger);

		const prepareStep = createPrepareStep({
			maxContextTokens: parentMaxContextTokens,
			budgetRatio: DEFAULT_CONTEXT_BUDGET_RATIO,
			maxSingleOutputChars: Math.floor(parentMaxContextTokens * 0.08 * 4),
			logger
		});

		const result = await withToolCallingRetry(
			async () => {
				const result = streamText({
					model: parentModel,
					system: systemPrompt,
					prompt: userPrompt,
					tools: tools as ToolSet,
					stopWhen: stepCountIs(maxSteps),
					prepareStep,
					abortSignal: signal,
					experimental_repairToolCall: repairToolCall,
					experimental_telemetry: { isEnabled: true }
				});

				await consumeStreamWithLogging(result, {
					onLogEntry,
					scope: 'Parent agent',
					stepIndex: 1,
					source: 'pipeline'
				});
				return result;
			},
			{
				providerName: providerConfig.providerName ?? providerConfig.providerId,
				modelName: parentModelName,
				signal,
				logger
			}
		);

		const [steps, totalUsage, finishReason, text] = await Promise.all([
			result.steps,
			result.totalUsage,
			result.finishReason,
			result.text
		]);
		tokenAccumulator.addParent(totalUsage);

		// Log generation diagnostics
		const totalToolCalls = steps.reduce((sum, step) => sum + step.toolCalls.length, 0);
		const toolNames = [...new Set(steps.flatMap((step) => step.toolCalls.map((tc) => tc.toolName)))];
		const tokenUsage = tokenAccumulator.toBreakdown();

		const completionMsg =
			`Agent completed: ${steps.length} steps, ${totalToolCalls} tool calls` +
			(toolNames.length > 0 ? ` (${toolNames.join(', ')})` : ' (no tools used)') +
			`, finish=${finishReason}` +
			`, tokens: parent=${tokenUsage.parent.totalTokens}` +
			`, workers=${tokenUsage.workers.totalTokens}` +
			`, total=${tokenUsage.total.totalTokens}`;
		logger.log(completionMsg);
		emitLog(onLogEntry, 'message', completionMsg, 1);

		if (totalToolCalls === 0) {
			logger.warn(
				`Model "${parentModelName}" returned without making any tool calls. ` +
					'This usually means the model does not support tool calling or ignored the tools. ' +
					`Response text: "${text.slice(0, 200)}${text.length > 200 ? '...' : ''}"`
			);
		}

		// Resolve provider name for user-facing warnings
		const searchProviderName =
			(await execContext.searchFacade.getActiveProviderName?.(facadeOptions)?.catch(() => null)) ?? null;

		const toolLabels: Record<string, { label: string; impact: string }> = {
			search: {
				label: searchProviderName ? `Web search (${searchProviderName})` : 'Web search',
				impact: 'Some results may be missing.'
			}
		};

		const warnings = breaker.getFailedTools().map((t) => {
			const info = toolLabels[t.name] ?? { label: t.name, impact: 'Results may be less accurate.' };
			return `${info.label} was unavailable during generation (${t.reason}). ${info.impact}`;
		});

		appendUrlWarnings(steps as unknown[], warnings);
		if (warnings.length > 0) {
			logger.warn(`Generation warnings (${warnings.length}): ${warnings.join(' | ')}`);
		}

		return { warnings, tokenUsage };
	};
}
