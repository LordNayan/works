/**
 * Reserved transport label for a response that may only be rendered by its own surface.
 * It can deny a copy, never authorize one. Do not send the response to a model for classification.
 */
export const DISPLAY_ONLY_CONTEXT = 'urn:ever:conversation:display-only:v1';

function containsReceipt(text: string) {
	// Older display surfaces carried the signed receipt but no transport label.
	return (
		text.includes('"expiresAt"') &&
		text.includes('"run"') &&
		/"digest"\s*:\s*"[a-f0-9]{64}"/.test(text) &&
		/"proof"\s*:\s*"[a-f0-9]{64}"/.test(text)
	);
}

function displayReceipt(row: Record<string, unknown>) {
	return (
		typeof row.run === 'string' &&
		Number.isSafeInteger(row.expiresAt) &&
		typeof row.proof === 'string' &&
		/^[a-f0-9]{64}$/.test(row.proof) &&
		typeof row.digest === 'string' &&
		/^[a-f0-9]{64}$/.test(row.digest)
	);
}

function hasDisplayMarker(value: string) {
	return value.includes(DISPLAY_ONLY_CONTEXT) || containsReceipt(value);
}

/**
 * Check the complete envelope before any lossy DTO conversion, title extraction, storage,
 * attachment processing or tool dispatch. Role and route overrides cannot clear a mark.
 * This protects structured results. It cannot recognize an arbitrary retyped sentence.
 */
export function hasDisplayOnlyContext(input: unknown): boolean {
	const stack: unknown[] = [input];
	const seen = new WeakSet<object>();
	while (stack.length) {
		const value = stack.pop();
		if (typeof value === 'string') {
			if (hasDisplayMarker(value)) return true;
			continue;
		}
		if (!value || typeof value !== 'object' || seen.has(value)) continue;
		seen.add(value);
		const row = value as Record<string, unknown>;
		if (displayReceipt(row)) return true;
		for (const key of Object.keys(row)) {
			if (key.includes(DISPLAY_ONLY_CONTEXT)) return true;
			stack.push(row[key]);
		}
	}
	return false;
}
