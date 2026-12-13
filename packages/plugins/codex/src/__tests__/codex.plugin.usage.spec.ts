import * as fs from 'fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CodexPlugin } from '../codex.plugin.js';
import * as processRunner from '../utils/process-runner.js';
import * as workspaceManager from '../utils/workspace-manager.js';
import type { ExecuteResult } from '../utils/process-runner.js';
import { CodexUsageCollector, type CodexRunUsage } from '../utils/usage-collector.js';
import { COMPLETED_RUN, COMPLETED_RUN_TOTAL_TOKENS, FAILED_RUN, SUB_AGENT_RUN } from './fixtures/codex-exec-json.js';
import {
	createMockContext,
	primeSuccessfulRunMocks,
	TEST_EXISTING,
	TEST_REQUEST,
	TEST_WORK
} from './helpers/codex-plugin-harness.js';

vi.mock('../utils/pipeline-helpers.js', async () => {
	const actual = await vi.importActual<typeof import('../utils/pipeline-helpers.js')>('../utils/pipeline-helpers.js');

	return {
		...actual,
		resolveSettings: vi.fn(),
		resolveExecutionAuth: vi.fn(),
		hasDeviceCodexAuth: vi.fn()
	};
});

vi.mock('../utils/process-runner.js', () => ({
	executeCodex: vi.fn()
}));

vi.mock('../utils/workspace-manager.js', async () => {
	const actual = await vi.importActual<typeof import('../utils/workspace-manager.js')>(
		'../utils/workspace-manager.js'
	);

	return {
		...actual,
		createWorkspace: vi.fn(),
		seedExistingItems: vi.fn(),
		seedMetadata: vi.fn(),
		readGeneratedItems: vi.fn(),
		collectMetadataFromItems: vi.fn(),
		writeGeneratedItems: vi.fn(),
		cleanupWorkspace: vi.fn()
	};
});

vi.mock('../utils/screenshot-capture.js', () => ({
	captureScreenshots: vi.fn()
}));

vi.mock('../utils/binary-manager.js', () => ({
	ensureBinary: vi.fn(),
	resolveExistingBinary: vi.fn()
}));

vi.mock('../utils/taxonomy-watcher.js', () => ({
	startTaxonomyWatcher: vi.fn(() => ({ stop: vi.fn() }))
}));

// Ever Works #56 / T-02: token usage read from `codex exec --json`, reported as the opencode plugin does
// (works#3670). Codex prints no price, so no cost is ever reported.
describe('CodexPlugin usage reporting', () => {
	let plugin: CodexPlugin;
	const work = TEST_WORK;
	const request = TEST_REQUEST;
	const existing = TEST_EXISTING;

	beforeEach(() => {
		plugin = new CodexPlugin();
		vi.clearAllMocks();
		primeSuccessfulRunMocks();
	});

	afterEach(async () => {
		await plugin.onUnload();
	});

	type UsageMetrics = {
		tokenUsage?: { total: { totalTokens: number } };
		totalCost?: number;
		custom?: { usage: CodexRunUsage };
	};

	function usageOf(lines: readonly string[]): CodexRunUsage | undefined {
		const collector = new CodexUsageCollector();
		for (const line of lines) {
			collector.consume(line);
		}
		return collector.summary();
	}

	function codexRun(overrides: Partial<ExecuteResult>) {
		return {
			promise: Promise.resolve({
				stdout: '',
				stderr: '',
				exitCode: 0,
				killed: false,
				duration: 1000,
				...overrides
			} satisfies ExecuteResult),
			kill: vi.fn()
		};
	}

	it('reports the run tokens where the platform reads them, with the breakdown in custom.usage', async () => {
		const usage = usageOf(COMPLETED_RUN);
		vi.mocked(processRunner.executeCodex).mockReturnValueOnce(
			codexRun({ stdout: COMPLETED_RUN.join('\n'), usage })
		);

		await plugin.onLoad(createMockContext());
		const result = await plugin.execute(work, request, existing);

		expect(result.success).toBe(true);
		const metrics = result.metrics as unknown as UsageMetrics;
		expect(metrics.tokenUsage).toEqual({ total: { totalTokens: COMPLETED_RUN_TOTAL_TOKENS } });
		expect(metrics.totalCost).toBeUndefined();
		expect(metrics.custom?.usage).toEqual(usage);
		expect(result.warnings).toBeUndefined();
	});

	it('records no usage when Codex printed no events', async () => {
		await plugin.onLoad(createMockContext());
		const result = await plugin.execute(work, request, existing);

		expect(result.success).toBe(true);
		expect(result.metrics).not.toHaveProperty('tokenUsage');
		expect(result.metrics).not.toHaveProperty('totalCost');
		expect(result.metrics).not.toHaveProperty('custom');
	});

	it('reports a partial total as a lower bound, with a warning', async () => {
		const usage = usageOf(SUB_AGENT_RUN);
		vi.mocked(processRunner.executeCodex).mockReturnValueOnce(
			codexRun({ stdout: SUB_AGENT_RUN.join('\n'), usage })
		);

		await plugin.onLoad(createMockContext());
		const result = await plugin.execute(work, request, existing);

		const metrics = result.metrics as unknown as UsageMetrics;
		expect(metrics.tokenUsage).toEqual({ total: { totalTokens: COMPLETED_RUN_TOTAL_TOKENS } });
		expect(metrics.custom?.usage).toMatchObject({ subAgents: 1, partial: true });
		expect(result.warnings).toEqual([expect.stringContaining('Codex usage is partial')]);
	});

	it('adds the structured-output recovery run to the generation run', async () => {
		const recoveredItem = {
			name: 'Recovered Item',
			description: 'Recovered from structured output',
			source_url: 'https://example.com/recovered',
			category: 'Testing',
			tags: ['test']
		};
		const writeSpy = vi.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined);
		const readSpy = vi
			.spyOn(fs.promises, 'readFile')
			.mockResolvedValue(JSON.stringify({ items: [recoveredItem] }) as never);
		vi.mocked(workspaceManager.readGeneratedItems)
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([recoveredItem] as never);
		vi.mocked(processRunner.executeCodex)
			.mockReturnValueOnce(codexRun({ stdout: FAILED_RUN.join('\n'), usage: usageOf(FAILED_RUN) }))
			.mockReturnValueOnce(codexRun({ stdout: COMPLETED_RUN.join('\n'), usage: usageOf(COMPLETED_RUN) }));

		try {
			await plugin.onLoad(createMockContext());
			const result = await plugin.execute(work, request, existing);

			expect(result.success).toBe(true);
			expect(processRunner.executeCodex).toHaveBeenCalledTimes(2);
			expect(processRunner.executeCodex).toHaveBeenLastCalledWith(
				expect.objectContaining({
					outputSchemaPath: expect.stringContaining('_meta'),
					outputLastMessagePath: expect.stringContaining('_meta')
				})
			);
			const metrics = result.metrics as unknown as UsageMetrics;
			expect(metrics.custom?.usage).toMatchObject({
				totalTokens: COMPLETED_RUN_TOTAL_TOKENS,
				turns: 2,
				turnsCompleted: 1,
				partial: true
			});
			expect(metrics.tokenUsage).toEqual({ total: { totalTokens: COMPLETED_RUN_TOTAL_TOKENS } });
		} finally {
			writeSpy.mockRestore();
			readSpy.mockRestore();
		}
	});

	it("names the failed turn's own error, not exec's routine stderr notices", async () => {
		vi.mocked(processRunner.executeCodex).mockReturnValueOnce(
			codexRun({
				exitCode: 1,
				stdout: FAILED_RUN.join('\n'),
				stderr: [
					'Reading additional input from stdin...',
					'WARNING: This thread is configured to ask a human for approval. `codex exec` runs non-interactively and immediately rejects approval requests it receives.',
					'- To review requests yourself, run this turn from the TUI.'
				].join('\n'),
				usage: usageOf(FAILED_RUN)
			})
		);

		await plugin.onLoad(createMockContext());
		const result = await plugin.execute(work, request, existing);

		expect(result.success).toBe(true);
		expect(result.warnings).toContain(
			'Codex finished with an error (unexpected status 401 Unauthorized: Incorrect API key provided).'
		);
	});

	it('names the first stderr line that is not a routine exec notice when the run printed no event', async () => {
		vi.mocked(processRunner.executeCodex).mockReturnValueOnce(
			codexRun({
				exitCode: 1,
				stderr: ['Reading additional input from stdin...', 'Error: failed to load the model catalog'].join('\n')
			})
		);

		await plugin.onLoad(createMockContext());
		const result = await plugin.execute(work, request, existing);

		expect(result.warnings).toContain('Codex finished with an error (Error: failed to load the model catalog).');
	});

	it('logs readable lines for the JSONL events, never the raw JSON', async () => {
		vi.mocked(processRunner.executeCodex).mockImplementationOnce((options) => {
			for (const line of COMPLETED_RUN) {
				options.onStdoutLine?.(line);
			}
			return codexRun({ stdout: COMPLETED_RUN.join('\n'), usage: usageOf(COMPLETED_RUN) });
		});
		const onLogEntry = vi.fn();

		await plugin.onLoad(createMockContext());
		await plugin.execute(work, request, existing, { onLogEntry } as never);

		const messages = onLogEntry.mock.calls.map(([entry]) => String(entry.message));
		expect(messages).toContain('Wrote 2 item files to the workspace root.');
		expect(messages).toContain(
			'Turn completed: 24763 input tokens (24448 cached), 1122 output tokens (640 reasoning)'
		);
		expect(messages.some((message) => message.startsWith('{"type"'))).toBe(false);
	});

	it("logs exec's routine stderr notices at debug and any other stderr line as a warning", async () => {
		const notices = [
			'Reading additional input from stdin...',
			'WARNING: This thread is configured to ask a human for approval. `codex exec` runs non-interactively and immediately rejects approval requests it receives.',
			'- To review requests yourself, run this turn from the TUI.'
		];
		vi.mocked(processRunner.executeCodex).mockImplementationOnce((options) => {
			for (const line of [...notices, 'Error: failed to load the model catalog']) {
				options.onStderrLine?.(line);
			}
			return codexRun({ stdout: COMPLETED_RUN.join('\n'), usage: usageOf(COMPLETED_RUN) });
		});
		const onLogEntry = vi.fn();

		await plugin.onLoad(createMockContext());
		await plugin.execute(work, request, existing, { onLogEntry } as never);

		const levelOf = (message: string) =>
			onLogEntry.mock.calls.find(([entry]) => entry.message === message)?.[0].level;
		for (const notice of notices) {
			expect(levelOf(notice)).toBe('debug');
		}
		expect(levelOf('Error: failed to load the model catalog')).toBe('warn');
	});

	it('reports a code edit usage in extra.usage, with no cost', async () => {
		const usage = usageOf(COMPLETED_RUN);
		vi.mocked(processRunner.executeCodex).mockReturnValueOnce(
			codexRun({ stdout: COMPLETED_RUN.join('\n'), usage })
		);

		await plugin.onLoad(createMockContext());
		const result = await plugin.executeCodeEdit(
			{ workspaceDir: '/nonexistent/codex-code-edit', prompt: 'Rename the title' },
			{ execContext: { settings: { apiKey: 'sk-test' } } }
		);

		expect(result.extra).toEqual({ exitCode: 0, usage });
		expect(result.costUsd).toBeUndefined();
		expect(result.warnings).toBeUndefined();
	});
});
