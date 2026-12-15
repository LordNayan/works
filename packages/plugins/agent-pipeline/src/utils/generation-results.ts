import type { MutableItemData, PluginLogger } from '@ever-works/plugin';

interface ProcessUrlExecutionResult {
	url: string;
	files: string[];
	count: number;
	error?: string;
	errorKind?: 'extraction' | 'empty' | 'worker' | 'aborted';
}

export function deduplicateGeneratedItems(items: MutableItemData[], logger: PluginLogger): MutableItemData[] {
	const seenUrls = new Set<string>();
	const seenNames = new Set<string>();
	const unique: MutableItemData[] = [];
	let dropped = 0;

	for (const item of items) {
		const urlKey = normalizeUrl(item.source_url);
		const nameKey = normalizeName(item.name);

		const isDuplicate = urlKey ? seenUrls.has(urlKey) : !!nameKey && seenNames.has(nameKey);
		if (isDuplicate) {
			dropped++;
			continue;
		}

		unique.push(item);
		if (urlKey) {
			seenUrls.add(urlKey);
		} else if (nameKey) {
			seenNames.add(nameKey);
		}
	}

	if (dropped > 0) {
		logger.log(`Deduplicated generated items: dropped ${dropped} duplicates (${items.length} -> ${unique.length})`);
	}

	return unique;
}

function normalizeUrl(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;

	try {
		const parsed = new URL(trimmed);
		const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
		const host = parsed.host.toLowerCase();
		const protocol = parsed.protocol.toLowerCase();
		return `${protocol}//${host}${pathname}${parsed.search}`;
	} catch {
		return trimmed.toLowerCase().replace(/\/+$/, '');
	}
}

function normalizeName(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const normalized = raw.trim().toLowerCase().replace(/\s+/g, ' ');
	return normalized || null;
}

function processUrlResult(value: unknown): ProcessUrlExecutionResult | undefined {
	const row = value as { toolName?: unknown; output?: unknown } | null;
	if (row?.toolName !== 'processUrl' || !row.output || typeof row.output !== 'object') return;
	return row.output as ProcessUrlExecutionResult;
}

export function collectProcessUrlFailures(steps: unknown[]): {
	totalUrls: number;
	failedUrls: number;
	sampleErrors: string[];
	failureCauses: string[];
} {
	let totalUrls = 0;
	let failedUrls = 0;
	const uniqueErrors = new Set<string>();
	const failuresByKind = new Map<string, number>();

	for (const step of steps) {
		const toolResults = (step as { toolResults?: unknown[] }).toolResults;
		if (!Array.isArray(toolResults)) continue;

		for (const toolResult of toolResults) {
			const result = processUrlResult(toolResult);
			if (!result) continue;
			totalUrls++;
			if (typeof result.error === 'string' && result.error.trim()) {
				failedUrls++;
				uniqueErrors.add(result.error.trim());
				const kind = result.errorKind ?? classifyProcessUrlError(result.error);
				failuresByKind.set(kind, (failuresByKind.get(kind) ?? 0) + 1);
			}
		}
	}

	return {
		totalUrls,
		failedUrls,
		sampleErrors: [...uniqueErrors].slice(0, 3),
		failureCauses: [...failuresByKind.entries()].map(([kind, count]) => formatFailureCause(kind, count))
	};
}

function classifyProcessUrlError(error: string): string {
	const normalized = error.toLowerCase();
	if (normalized.includes('processing failed') || normalized.includes('content extraction')) return 'extraction';
	if (normalized.includes('no items retrieved') || normalized.includes('empty content')) return 'empty';
	if (normalized.includes('aborted')) return 'aborted';
	return 'worker';
}

function formatFailureCause(kind: string, count: number): string {
	const plural = count === 1 ? '' : 's';

	switch (kind) {
		case 'extraction':
			return `${count} processing failure${plural}`;
		case 'empty':
			return `${count} processed page${plural} with no items`;
		case 'aborted':
			return `${count} aborted URL${plural}`;
		default:
			return `${count} worker failure${plural}`;
	}
}
