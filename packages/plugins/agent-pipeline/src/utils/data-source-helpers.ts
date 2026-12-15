import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createItemLookupIndex, isItemDuplicate } from '@ever-works/plugin';
import type {
	MutableItemData,
	PipelineExecutionOptions,
	WorkReference,
	GenerationRequest,
	ExistingItems,
	PluginLogger
} from '@ever-works/plugin';
import { extractKeywordsFromPrompt } from '@ever-works/plugin/keywords';

export const extractSimpleKeywords = extractKeywordsFromPrompt;

/**
 * Appends data-source items to the JSONL index so the agent avoids recreating them.
 */
export async function appendToJsonlIndex(workspacePath: string, items: MutableItemData[]): Promise<void> {
	if (items.length === 0) return;

	const indexPath = join(workspacePath, '_meta', 'existing-items.jsonl');

	let existing = '';
	try {
		existing = await readFile(indexPath, 'utf-8');
	} catch {
		// File may not exist yet
	}

	const newLines = items
		.map((item) => JSON.stringify({ slug: item.slug, name: item.name, source_url: item.source_url }))
		.join('\n');

	const content = existing
		? (existing.endsWith('\n') ? existing : existing + '\n') + newLines + '\n'
		: newLines + '\n';

	await writeFile(indexPath, content, 'utf-8');
}

export async function queryDataSources(
	execContext: NonNullable<PipelineExecutionOptions['execContext']>,
	work: WorkReference,
	userId: string,
	request: GenerationRequest,
	existing: ExistingItems,
	workspacePath: string,
	logger: PluginLogger
): Promise<MutableItemData[]> {
	if (!execContext.dataSourceFacade?.isConfigured()) return [];

	try {
		const keywords = extractSimpleKeywords(request.prompt, work.name);
		const result = await execContext.dataSourceFacade.queryAll({
			workId: work.id,
			userId,
			pluginConfig: request.pluginConfig,
			filterContext: { prompt: request.prompt, subject: work.name, keywords }
		});

		for (const err of result.errors) {
			logger.warn(`Data source ${err.sourceId} failed: ${err.error}`);
		}

		if (result.items.length === 0) return [];

		const lookupIndex = createItemLookupIndex(existing.items as MutableItemData[]);
		const newItems = (result.items as MutableItemData[]).filter((item) => !isItemDuplicate(item, lookupIndex));
		await appendToJsonlIndex(workspacePath, newItems);
		logger.log(`Data sources: ${result.items.length} queried, ${newItems.length} new items`);
		return newItems;
	} catch (error) {
		logger.warn(`Data source query failed: ${error instanceof Error ? error.message : String(error)}`);
		return [];
	}
}
