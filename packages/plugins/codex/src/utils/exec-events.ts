/**
 * Reading `codex exec --json` stdout. Event schema at the pinned tag, openai/codex rust-v0.177.4 (read from source; no
 * binary was run):
 *
 * - exec prints one JSON object per stdout line (`codex-rs/exec/src/event_processor_with_jsonl_output.rs:114-123`), a
 *   `ThreadEvent` tagged by `type` (`codex-rs/exec/src/exec_events.rs:9-38`): `thread.started { thread_id }`,
 *   `turn.started {}`, `turn.completed { usage }`, `turn.failed { error: { message } }`,
 *   `item.started` / `item.updated` / `item.completed { item }` and `error { message }`;
 * - an item is `{ id, type, ...details }` (`exec_events.rs:97-134`), its `type` one of `agent_message { text }`,
 *   `reasoning { text }`, `command_execution { command, aggregated_output, exit_code, status }`,
 *   `file_change { changes: [{ path, kind }], status }`, `mcp_tool_call { server, tool, arguments, result, error,
 *   status }`, `collab_tool_call { tool, sender_thread_id, receiver_thread_ids, prompt, agents_states, status }`,
 *   `web_search { call_id, query, action }`, `todo_list { items: [{ text, completed }] }` or `error { message }`
 *   (`:136-330`);
 * - `usage` is `{ input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens }`
 *   (`:60-74`).
 *
 * A stdout line that is not a JSON object with a string `type` is passed through unchanged.
 */

/** One parsed `codex exec --json` line. */
export type CodexExecEvent = Readonly<Record<string, unknown>> & { readonly type: string };

/** A readable log line for one stdout line, with the level it is logged at. */
export interface CodexLogLine {
	readonly level: 'info' | 'warn';
	readonly message: string;
}

/** The `usage` object of a `turn.completed` event (`exec_events.rs:60-74`), every count a finite number. */
export interface CodexTurnUsage {
	readonly inputTokens: number;
	readonly cachedInputTokens: number;
	readonly cacheWriteInputTokens: number;
	readonly outputTokens: number;
	readonly reasoningOutputTokens: number;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function readText(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readCount(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** The event on `line`, or `undefined` for a line that is not a JSON object with a string `type`. */
export function parseExecEvent(line: string): CodexExecEvent | undefined {
	const trimmed = line.trim();
	if (!trimmed.startsWith('{')) {
		return undefined;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return undefined;
	}
	const record = asRecord(parsed);
	return record && typeof record.type === 'string' ? (record as CodexExecEvent) : undefined;
}

/** The token counts of a `turn.completed.usage` object; a missing or non-numeric count reads as 0. */
export function readTurnUsage(value: unknown): CodexTurnUsage {
	const usage = asRecord(value) ?? {};
	return {
		inputTokens: readCount(usage.input_tokens),
		cachedInputTokens: readCount(usage.cached_input_tokens),
		cacheWriteInputTokens: readCount(usage.cache_write_input_tokens),
		outputTokens: readCount(usage.output_tokens),
		reasoningOutputTokens: readCount(usage.reasoning_output_tokens)
	};
}

function info(message: string): CodexLogLine {
	return { level: 'info', message };
}

function warn(message: string): CodexLogLine {
	return { level: 'warn', message };
}

function textLine(prefix: string, value: unknown): CodexLogLine | undefined {
	const text = readText(value);
	return text ? info(`${prefix}${text}`) : undefined;
}

function describeCommand(item: Record<string, unknown>): CodexLogLine {
	const command = readText(item.command) ?? '(command)';
	const status = readText(item.status);
	if (status === 'declined') {
		return warn(`Command declined: ${command}`);
	}
	const exitCode = typeof item.exit_code === 'number' ? item.exit_code : undefined;
	if (status === 'failed' || (exitCode !== undefined && exitCode !== 0)) {
		return warn(`Command failed (exit ${exitCode ?? 'unknown'}): ${command}`);
	}
	return info(`Command finished: ${command}`);
}

function describeFileChange(item: Record<string, unknown>): CodexLogLine {
	const changes = Array.isArray(item.changes) ? item.changes : [];
	const summary = changes
		.map((change) => {
			const record = asRecord(change) ?? {};
			return `${readText(record.kind) ?? 'change'} ${readText(record.path) ?? 'unknown path'}`;
		})
		.join(', ');
	if (readText(item.status) === 'failed') {
		return warn(`File change failed: ${summary || 'no files'}`);
	}
	return info(`Files changed: ${summary || 'no files'}`);
}

function describeToolCall(item: Record<string, unknown>): CodexLogLine {
	const name = [readText(item.server), readText(item.tool)].filter(Boolean).join('.') || 'tool';
	const error = readText(asRecord(item.error)?.message);
	if (error) {
		return warn(`Tool ${name} failed: ${error}`);
	}
	return info(`Tool ${name} ${readText(item.status) ?? 'finished'}`);
}

function describeTodoList(item: Record<string, unknown>): CodexLogLine {
	const steps = Array.isArray(item.items) ? item.items : [];
	const done = steps.filter((step) => asRecord(step)?.completed === true).length;
	return info(`Plan: ${done} of ${steps.length} step(s) done`);
}

type ItemDescriber = (item: Record<string, unknown>) => CodexLogLine | undefined;

const COMPLETED_ITEM_DESCRIBERS = new Map<string, ItemDescriber>([
	['agent_message', (item) => textLine('', item.text)],
	['reasoning', (item) => textLine('Reasoning: ', item.text)],
	['command_execution', describeCommand],
	['file_change', describeFileChange],
	['mcp_tool_call', describeToolCall],
	['collab_tool_call', (item) => info(`Sub-agent ${readText(item.tool) ?? 'call'} ${readText(item.status) ?? ''}`)],
	['web_search', (item) => textLine('Web search: ', item.query)],
	['todo_list', describeTodoList],
	['error', (item) => warn(`Error: ${readText(item.message) ?? 'unknown error'}`)]
]);

function describeItemEvent(event: CodexExecEvent): CodexLogLine | undefined {
	const item = asRecord(event.item);
	const itemType = readText(item?.type);
	if (!item || !itemType) {
		return undefined;
	}
	if (event.type === 'item.started') {
		// A command is the one item worth seeing as it starts: it can run for minutes.
		return itemType === 'command_execution' ? info(`Running: ${readText(item.command) ?? '(command)'}`) : undefined;
	}
	if (event.type !== 'item.completed') {
		// `item.updated` repeats a running item (todo list progress); its completion is logged instead.
		return undefined;
	}
	const describe = COMPLETED_ITEM_DESCRIBERS.get(itemType);
	return describe ? describe(item) : info(`${itemType} finished`);
}

function describeTurnUsage(event: CodexExecEvent): CodexLogLine {
	const usage = readTurnUsage(event.usage);
	return info(
		`Turn completed: ${usage.inputTokens} input tokens (${usage.cachedInputTokens} cached), ` +
			`${usage.outputTokens} output tokens (${usage.reasoningOutputTokens} reasoning)`
	);
}

const EVENT_DESCRIBERS = new Map<string, (event: CodexExecEvent) => CodexLogLine | undefined>([
	['thread.started', (event) => info(`Codex thread started (${readText(event.thread_id) ?? 'no id'})`)],
	['turn.started', () => info('Turn started')],
	['turn.completed', describeTurnUsage],
	['turn.failed', (event) => warn(`Turn failed: ${readText(asRecord(event.error)?.message) ?? 'unknown error'}`)],
	['item.started', describeItemEvent],
	['item.updated', describeItemEvent],
	['item.completed', describeItemEvent],
	['error', (event) => warn(`Error: ${readText(event.message) ?? 'unknown error'}`)]
]);

/**
 * The readable log line for one `codex exec --json` stdout line, or `undefined` for a line not worth logging (blank, or
 * a progress update whose completion is logged instead). An event type this version does not know is logged by its type
 * only; a stdout line that is not an event is logged as its text.
 */
export function describeExecLine(line: string): CodexLogLine | undefined {
	const event = parseExecEvent(line);
	if (!event) {
		const text = line.trim();
		return text ? info(text) : undefined;
	}
	const describe = EVENT_DESCRIBERS.get(event.type);
	// An event type a later CLI adds: name it, but do not log fields whose meaning this version cannot know.
	return describe ? describe(event) : info(`Codex event: ${event.type}`);
}

/** What a finished run's stdout says about how it ended. */
export interface CodexExecOutcome {
	/**
	 * Why the run failed: the last `turn.failed` message, else the last `error` event's message (exec prints a failed
	 * turn's own error, falling back to the last `error` event, `event_processor_with_jsonl_output.rs:584-604`).
	 */
	readonly errorMessage?: string;
	/** The text of the last completed `agent_message` item. */
	readonly agentMessage?: string;
	/** True when at least one stdout line was a `codex exec --json` event. */
	readonly sawEvents: boolean;
}

function turnFailureMessage(event: CodexExecEvent): string | undefined {
	return event.type === 'turn.failed' ? readText(asRecord(event.error)?.message) : undefined;
}

function streamErrorMessage(event: CodexExecEvent): string | undefined {
	return event.type === 'error' ? readText(event.message) : undefined;
}

function agentMessageText(event: CodexExecEvent): string | undefined {
	const item = event.type === 'item.completed' ? asRecord(event.item) : undefined;
	return item?.type === 'agent_message' ? readText(item.text) : undefined;
}

/** The last value `pick` finds among `events`, newest wins. */
function lastFound(
	events: readonly CodexExecEvent[],
	pick: (event: CodexExecEvent) => string | undefined
): string | undefined {
	let found: string | undefined;
	for (const event of events) {
		found = pick(event) ?? found;
	}
	return found;
}

/** Reads a finished run's stdout (every line) into a {@link CodexExecOutcome}. */
export function readExecOutcome(stdout: string): CodexExecOutcome {
	const events = stdout
		.split('\n')
		.map(parseExecEvent)
		.filter((event): event is CodexExecEvent => event !== undefined);
	return {
		errorMessage: lastFound(events, turnFailureMessage) ?? lastFound(events, streamErrorMessage),
		agentMessage: lastFound(events, agentMessageText),
		sawEvents: events.length > 0
	};
}
