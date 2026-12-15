import type { PipelineExecutionOptions, FacadeOptions } from '@ever-works/plugin';
import { wrapLanguageModel } from 'ai';
import type { LanguageModelV3 } from '@ai-sdk/provider';

/**
 * Wrap a model and strip assistant reasoning parts from prompt history.
 * This reduces context pressure during long tool-calling sessions.
 */
export function wrapReasoningFilteredModel(model: LanguageModelV3): LanguageModelV3 {
	return wrapLanguageModel({
		model,
		middleware: {
			specificationVersion: 'v3',
			transformParams: async ({ params }) => ({
				...params,
				prompt: params.prompt.map((msg) =>
					msg.role === 'assistant' && Array.isArray(msg.content)
						? { ...msg, content: msg.content.filter((part) => part.type !== 'reasoning') }
						: msg
				)
			})
		}
	}) as LanguageModelV3;
}

export async function resolveAiProvider(
	execContext: NonNullable<PipelineExecutionOptions['execContext']>,
	facadeOptions: FacadeOptions
): Promise<{
	providerConfig: Awaited<ReturnType<typeof execContext.aiFacade.getProviderConfig>> | null;
	modelName: string | null;
}> {
	const providerConfig = await execContext.aiFacade.getProviderConfig(facadeOptions);
	if (!providerConfig.baseUrl || !providerConfig.apiKey) {
		return { providerConfig: null, modelName: null };
	}
	const { parentModelName } = getExecutionModelNames(providerConfig);
	const modelName = parentModelName;
	if (!modelName) {
		return { providerConfig, modelName: null };
	}
	return { providerConfig, modelName };
}

export function getExecutionModelNames(
	providerConfig: Awaited<
		ReturnType<NonNullable<PipelineExecutionOptions['execContext']>['aiFacade']['getProviderConfig']>
	>
): { parentModelName: string | null; workerModelName: string | null } {
	return {
		parentModelName: providerConfig.routing.complexModel || providerConfig.defaultModel || null,
		workerModelName: providerConfig.defaultModel || providerConfig.routing.complexModel || null
	};
}
