import type { GenerateStatus } from '@/lib/api/types-only';

/**
 * Get progress percentage for a generation status.
 * Uses dynamic progress data from the pipeline plugin.
 */
export function getStepProgress(status: GenerateStatus | undefined): number {
    if (!status?.step) return 0;

    // Use dynamic progress from pipeline if available
    if (status.progress !== undefined) {
        return Math.round(status.progress);
    }

    // Calculate from step index if available
    if (
        status.stepIndex !== undefined &&
        status.totalSteps !== undefined &&
        status.totalSteps > 0
    ) {
        return Math.round(((status.stepIndex + 1) / status.totalSteps) * 100);
    }

    // No progress info available - return 0
    return 0;
}

/** A step label under `dashboard.workDetail.progress.steps`. */
export type GenerationStepLabelKey =
    | 'promptComparison'
    | 'promptProcessing'
    | 'domainDetection'
    | 'aiFirstItemsGeneration'
    | 'searchQueriesGeneration'
    | 'webSearch'
    | 'contentRetrieval'
    | 'contentFiltering'
    | 'itemsExtraction'
    | 'deduplicationDataAggregation'
    | 'categoriesTagsProcessing'
    | 'sourcesValidation'
    | 'badgesProcessing'
    | 'imageCapture'
    | 'markdownGeneration'
    | 'prepareContext'
    | 'generateItems'
    | 'collectResults'
    | 'captureScreenshots'
    | 'cleanup'
    | 'syncing';

/**
 * The API reports a step by the English name the pipeline plugin gives it (`name` in the plugin's
 * step list, e.g. "Generate Items"), or by a bare step id such as the scheduled sync's "syncing".
 * Known ones are shown in the page's language; a step a plugin adds later keeps the API's text.
 */
const STEP_LABELS = new Map<string, GenerationStepLabelKey>([
    ['Prompt Comparison', 'promptComparison'],
    ['Prompt Processing', 'promptProcessing'],
    ['Domain Detection', 'domainDetection'],
    ['AI First Items Generation', 'aiFirstItemsGeneration'],
    ['Search Queries Generation', 'searchQueriesGeneration'],
    ['Web Search', 'webSearch'],
    ['Content Retrieval', 'contentRetrieval'],
    ['Content Filtering', 'contentFiltering'],
    ['Items Extraction', 'itemsExtraction'],
    ['Deduplication and Data Aggregation', 'deduplicationDataAggregation'],
    ['Categories and Tags Processing', 'categoriesTagsProcessing'],
    ['Sources Validation', 'sourcesValidation'],
    ['Badges Processing', 'badgesProcessing'],
    ['Image Capture', 'imageCapture'],
    ['Markdown Generation', 'markdownGeneration'],
    ['Prepare Context', 'prepareContext'],
    ['Generate Items', 'generateItems'],
    ['Collect Results', 'collectResults'],
    ['Capture Screenshots', 'captureScreenshots'],
    ['Cleanup', 'cleanup'],
    ['syncing', 'syncing'],
]);

function labelStep(text: string, translateStep: (key: GenerationStepLabelKey) => string): string {
    const key = STEP_LABELS.get(text);
    if (!key) {
        return text;
    }
    return translateStep(key);
}

/**
 * Get human-readable step text in the reader's language.
 * Prefers the static `stepName` (e.g. "Generate Items") for a clean label.
 * Falls back to `step` when `stepName` is not set.
 */
export function getStepText(
    status: GenerateStatus | undefined,
    fallbackText: string,
    translateStep: (key: GenerationStepLabelKey) => string,
): string {
    if (!status?.step) {
        return fallbackText;
    }

    if (status.stepName) {
        return labelStep(status.stepName, translateStep);
    }

    return labelStep(status.step, translateStep);
}

/**
 * Get items-processed text when available, worded by `formatItemsProcessed`
 * in the reader's language. Returns undefined when not applicable.
 */
export function getItemsProcessedText(
    status: GenerateStatus | undefined,
    formatItemsProcessed: (count: number) => string,
): string | undefined {
    if (status?.itemsProcessed !== undefined && status.itemsProcessed > 0) {
        return formatItemsProcessed(status.itemsProcessed);
    }
    return undefined;
}
