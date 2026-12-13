/**
 * Hand-written `codex exec --json` stdout lines, shaped after the pinned tag openai/codex rust-v0.177.4 (no binary was
 * run to record these):
 *
 * - every line is one serialized `ThreadEvent`, `serde(tag = "type")`, so `type` comes first
 *   (`codex-rs/exec/src/exec_events.rs:9-38`; printed by `codex-rs/exec/src/event_processor_with_jsonl_output.rs:114-123`);
 * - `thread.started { thread_id }` (`exec_events.rs:40-44`), `turn.started {}` (`:46-48`),
 *   `turn.completed { usage }` (`:50-53`), `turn.failed { error: { message } }` (`:55-58`, `:91-95`),
 *   `error { message }` (`:35-37`);
 * - `usage = { input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens }`
 *   (`:60-74`), the thread's running total (`event_processor_with_jsonl_output.rs:125-136`);
 * - an item is `{ id, type, ...details }` (`exec_events.rs:97-134`), ids `item_<n>`
 *   (`event_processor_with_jsonl_output.rs:110-112`): `agent_message { text }` (`exec_events.rs:136-145`),
 *   `reasoning { text }` (`:147-151`), `command_execution { command, aggregated_output, exit_code, status }` with
 *   `status` `in_progress | completed | failed | declined` (`:153-171`), `file_change { changes: [{ path, kind }],
 *   status }` (`:173-203`), `collab_tool_call { tool, sender_thread_id, receiver_thread_ids, prompt, agents_states,
 *   status }` (`:225-264`; a spawn is printed as a started + completed pair, `event_processor_with_jsonl_output.rs:380-413`),
 *   `mcp_tool_call { server, tool, arguments, result, error, status }` (`exec_events.rs:283-299`),
 *   `web_search { call_id, query, action }` (`:301-312`; `action` per `codex-rs/protocol/src/models.rs:2216-2244`),
 *   `todo_list { items: [{ text, completed }] }` (`exec_events.rs:320-330`) and `error { message }` (`:314-318`).
 *
 * The token counts are invented but keep upstream's invariants: cached ⊂ input, reasoning ⊂ output.
 */

const THREAD_ID = '0199a213-81c0-7800-8aa1-bbab2a035a53';

function line(value: Record<string, unknown>): string {
	return JSON.stringify(value);
}

export const THREAD_STARTED = line({ type: 'thread.started', thread_id: THREAD_ID });

export const TURN_STARTED = line({ type: 'turn.started' });

export const REASONING = line({
	type: 'item.completed',
	item: { id: 'item_0', type: 'reasoning', text: '**Planning the research**' }
});

export const COMMAND_STARTED = line({
	type: 'item.started',
	item: {
		id: 'item_1',
		type: 'command_execution',
		command: "bash -lc 'ls _meta'",
		aggregated_output: '',
		exit_code: null,
		status: 'in_progress'
	}
});

export const COMMAND_COMPLETED = line({
	type: 'item.completed',
	item: {
		id: 'item_1',
		type: 'command_execution',
		command: "bash -lc 'ls _meta'",
		aggregated_output: 'existing-items.json\nmetadata.json\n',
		exit_code: 0,
		status: 'completed'
	}
});

export const COMMAND_FAILED = line({
	type: 'item.completed',
	item: {
		id: 'item_2',
		type: 'command_execution',
		command: "bash -lc 'curl https://example.com'",
		aggregated_output: 'curl: (6) Could not resolve host: example.com\n',
		exit_code: 6,
		status: 'failed'
	}
});

export const WEB_SEARCH = line({
	type: 'item.completed',
	item: {
		id: 'item_3',
		type: 'web_search',
		call_id: 'ws_0d2f6c1a',
		query: 'best open source testing tools',
		action: { type: 'search', query: 'best open source testing tools' }
	}
});

export const TODO_STARTED = line({
	type: 'item.started',
	item: {
		id: 'item_4',
		type: 'todo_list',
		items: [
			{ text: 'Research tools', completed: false },
			{ text: 'Write item files', completed: false }
		]
	}
});

export const TODO_UPDATED = line({
	type: 'item.updated',
	item: {
		id: 'item_4',
		type: 'todo_list',
		items: [
			{ text: 'Research tools', completed: true },
			{ text: 'Write item files', completed: false }
		]
	}
});

export const FILE_CHANGE = line({
	type: 'item.completed',
	item: {
		id: 'item_5',
		type: 'file_change',
		changes: [
			{ path: '/tmp/codex-generator/user1/dir1/vitest.json', kind: 'add' },
			{ path: '/tmp/codex-generator/user1/dir1/playwright.json', kind: 'add' }
		],
		status: 'completed'
	}
});

export const TODO_COMPLETED = line({
	type: 'item.completed',
	item: {
		id: 'item_4',
		type: 'todo_list',
		items: [
			{ text: 'Research tools', completed: true },
			{ text: 'Write item files', completed: true }
		]
	}
});

export const AGENT_MESSAGE = line({
	type: 'item.completed',
	item: { id: 'item_6', type: 'agent_message', text: 'Wrote 2 item files to the workspace root.' }
});

export const TURN_COMPLETED = line({
	type: 'turn.completed',
	usage: {
		input_tokens: 24763,
		cached_input_tokens: 24448,
		cache_write_input_tokens: 0,
		output_tokens: 1122,
		reasoning_output_tokens: 640
	}
});

/** A full successful run: one turn, ending in `turn.completed`. */
export const COMPLETED_RUN: readonly string[] = [
	THREAD_STARTED,
	TURN_STARTED,
	REASONING,
	COMMAND_STARTED,
	COMMAND_COMPLETED,
	WEB_SEARCH,
	TODO_STARTED,
	TODO_UPDATED,
	FILE_CHANGE,
	TODO_COMPLETED,
	AGENT_MESSAGE,
	TURN_COMPLETED
];

/** `input_tokens + output_tokens` of {@link TURN_COMPLETED}. */
export const COMPLETED_RUN_TOTAL_TOKENS = 24763 + 1122;

export const STREAM_ERROR = line({
	type: 'error',
	message:
		'stream disconnected before completion: error sending request for url (https://api.openai.com/v1/responses)'
});

export const TURN_FAILED = line({
	type: 'turn.failed',
	error: { message: 'unexpected status 401 Unauthorized: Incorrect API key provided' }
});

/** A failed run: the turn started, then failed; `turn.failed` carries no usage. */
export const FAILED_RUN: readonly string[] = [THREAD_STARTED, TURN_STARTED, REASONING, STREAM_ERROR, TURN_FAILED];

/** A run killed or interrupted mid-turn: an interrupted turn prints neither `turn.completed` nor `turn.failed`. */
export const INTERRUPTED_RUN: readonly string[] = [THREAD_STARTED, TURN_STARTED, REASONING, COMMAND_STARTED];

export const SUB_AGENT_SPAWN_STARTED = line({
	type: 'item.started',
	item: {
		id: 'item_7',
		type: 'collab_tool_call',
		tool: 'spawn_agent',
		sender_thread_id: THREAD_ID,
		receiver_thread_ids: ['0199a214-0b5e-7c31-9d1e-5f0c4a1e7b20'],
		prompt: null,
		agents_states: {},
		status: 'in_progress'
	}
});

export const SUB_AGENT_SPAWN_COMPLETED = line({
	type: 'item.completed',
	item: {
		id: 'item_7',
		type: 'collab_tool_call',
		tool: 'spawn_agent',
		sender_thread_id: THREAD_ID,
		receiver_thread_ids: ['0199a214-0b5e-7c31-9d1e-5f0c4a1e7b20'],
		prompt: null,
		agents_states: {},
		status: 'completed'
	}
});

/** A completed run that spawned one sub-agent, whose tokens exec does not print. */
export const SUB_AGENT_RUN: readonly string[] = [
	THREAD_STARTED,
	TURN_STARTED,
	SUB_AGENT_SPAWN_STARTED,
	SUB_AGENT_SPAWN_COMPLETED,
	AGENT_MESSAGE,
	TURN_COMPLETED
];

export const MCP_TOOL_FAILED = line({
	type: 'item.completed',
	item: {
		id: 'item_8',
		type: 'mcp_tool_call',
		server: 'docs',
		tool: 'search',
		arguments: { q: 'vitest' },
		result: null,
		error: { message: 'tool call timed out' },
		status: 'failed'
	}
});

export const ERROR_ITEM = line({
	type: 'item.completed',
	item: { id: 'item_9', type: 'error', message: 'Falling back from WebSockets to HTTPS transport.' }
});
