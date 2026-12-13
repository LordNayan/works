import { spawn, type ChildProcess } from 'child_process';
import { buildSubprocessEnv } from './subprocess-env.js';
import { CodexUsageCollector, type CodexRunUsage } from './usage-collector.js';

const MAX_BUFFER_SIZE = 10 * 1024 * 1024;
const KILL_TIMEOUT_MS = 5000;
// M-25: cap the un-newlined remainder. See claude-code/process-runner.ts.
const MAX_REMAINDER_BYTES = 1024 * 1024;
/**
 * How long to wait, after the process exits, for its stdout/stderr to drain. Node may fire `exit` while the pipes
 * still hold the last lines, and with `--json` the last stdout line is `turn.completed`, the only one that carries
 * usage; `close` fires once they are drained. The wait is bounded because a grandchild that inherited the pipes can
 * keep them open after Codex itself has exited.
 */
const STDIO_DRAIN_GRACE_MS = 2000;

export interface ExecuteOptions {
	readonly command?: string;
	readonly prompt: string;
	readonly cwd: string;
	readonly env: Record<string, string>;
	readonly model?: string;
	readonly bypassApprovalsAndSandbox?: boolean;
	readonly outputSchemaPath?: string;
	readonly outputLastMessagePath?: string;
	readonly signal?: AbortSignal;
	/** Every non-blank stdout line, raw: with `--json` that is one JSONL event per line (see `exec-events.ts`). */
	readonly onStdoutLine?: (line: string) => void;
	readonly onStderrLine?: (line: string) => void;
}

export interface ExecuteResult {
	readonly stdout: string;
	readonly stderr: string;
	readonly exitCode: number | null;
	readonly killed: boolean;
	readonly duration: number;
	/**
	 * Tokens read from the run's `turn.completed` event (see `usage-collector.ts`); `undefined` when the run printed no
	 * turn event, so no usage is claimed.
	 */
	readonly usage?: CodexRunUsage;
}

/**
 * The `codex exec` arguments. Every flag exists at the pinned CLI, openai/codex rust-v0.177.4:
 * `--sandbox`, `--model` and `--dangerously-bypass-approvals-and-sandbox` in
 * `codex-rs/utils/cli/src/shared_options.rs:25-27, 42-45, 56-63`; `--skip-git-repo-check`, `--ignore-user-config`,
 * `--output-schema`, `--json` and `--output-last-message` in `codex-rs/exec/src/cli.rs:62-64, 75-77, 83-86, 95-102,
 * 104-111`.
 */
export function buildExecArgs(options: ExecuteOptions): string[] {
	const args = ['exec'];
	if (options.bypassApprovalsAndSandbox) {
		args.push('--dangerously-bypass-approvals-and-sandbox');
	} else {
		// `--full-auto` was removed from `codex exec` in CLI 0.147.0 (openai/codex#36054); its documented successor is
		// `--sandbox workspace-write`. Exec has no `-a` / `--ask-for-approval` flag. Since 0.174.0 (openai/codex#63515)
		// exec no longer forces approvals to `never` on this path: rust-v0.166.0 set `approval_policy:
		// Some(AskForApproval::Never)` (`codex-rs/exec/src/lib.rs:597`), rust-v0.177.4 sets `Never` only with the bypass
		// flag (`lib.rs:666`). A sandboxed run now uses the default policy, under which exec rejects every approval
		// request at once (`codex-rs/exec/src/approval_warning.rs`): a command can still never leave the sandbox.
		args.push('--sandbox', 'workspace-write');
	}
	args.push('--skip-git-repo-check');
	// Security: do not load `$CODEX_HOME/config.toml` ("auth still uses `CODEX_HOME`", `cli.rs:75-77`). Without a
	// CODEX_HOME override (api-key and access-token modes) that is the server user's `~/.codex/config.toml`, where an
	// `approval_policy`, `approvals_reviewer` or `sandbox_mode` would otherwise loosen the posture set here.
	args.push('--ignore-user-config');
	// One JSONL event per stdout line, so the run's token usage can be read (`usage-collector.ts`).
	args.push('--json');
	if (options.model) {
		args.push('--model', options.model);
	}
	if (options.outputSchemaPath) {
		args.push('--output-schema', options.outputSchemaPath);
	}
	if (options.outputLastMessagePath) {
		args.push('--output-last-message', options.outputLastMessagePath);
	}
	// Security: terminate option parsing with `--` so a prompt that begins
	// with `-` is treated as a positional argument, not a CLI flag.
	args.push('--', options.prompt);
	return args;
}

/** Splits a stream into non-blank lines, flushing an over-long un-newlined remainder (M-25). */
function createLineReader(streamName: 'stdout' | 'stderr', onLine: (line: string) => void) {
	let remainder = '';
	return {
		push(text: string): void {
			const lines = (remainder + text).split('\n');
			remainder = lines.pop() ?? '';
			for (const line of lines) {
				if (line.trim()) {
					onLine(line);
				}
			}
			if (remainder.length > MAX_REMAINDER_BYTES) {
				onLine(`[codex: ${streamName} line exceeded ${MAX_REMAINDER_BYTES} bytes without a newline; flushed]`);
				onLine(remainder);
				remainder = '';
			}
		},
		flush(): void {
			if (remainder.trim()) {
				onLine(remainder);
			}
			remainder = '';
		}
	};
}

function appendCapped(buffer: string, text: string): string {
	if (buffer.length >= MAX_BUFFER_SIZE) {
		return buffer;
	}
	const next = buffer + text;
	return next.length > MAX_BUFFER_SIZE ? next.slice(0, MAX_BUFFER_SIZE) : next;
}

export function executeCodex(options: ExecuteOptions): {
	promise: Promise<ExecuteResult>;
	kill: () => void;
} {
	let childProcess: ChildProcess | null = null;
	let killed = false;

	const kill = () => {
		if (!childProcess || killed) {
			return;
		}
		killed = true;
		childProcess.kill('SIGTERM');

		const killTimer = setTimeout(() => {
			if (childProcess && !childProcess.killed) {
				childProcess.kill('SIGKILL');
			}
		}, KILL_TIMEOUT_MS);

		childProcess.on('exit', () => {
			clearTimeout(killTimer);
		});
	};

	const promise = new Promise<ExecuteResult>((resolve, reject) => {
		const startTime = Date.now();
		const usage = new CodexUsageCollector();
		const stdoutLines = createLineReader('stdout', (line) => {
			usage.consume(line);
			options.onStdoutLine?.(line);
		});
		const stderrLines = createLineReader('stderr', (line) => options.onStderrLine?.(line));

		childProcess = spawn(options.command ?? 'codex', buildExecArgs(options), {
			cwd: options.cwd,
			env: buildSubprocessEnv(options.env),
			stdio: ['ignore', 'pipe', 'pipe']
		});

		let stdout = '';
		let stderr = '';
		let exitCode: number | null = null;
		let drainTimer: ReturnType<typeof setTimeout> | undefined;
		let settled = false;

		childProcess.stdout?.on('data', (chunk: Buffer) => {
			const text = chunk.toString('utf-8');
			stdout = appendCapped(stdout, text);
			stdoutLines.push(text);
		});

		childProcess.stderr?.on('data', (chunk: Buffer) => {
			const text = chunk.toString('utf-8');
			stderr = appendCapped(stderr, text);
			stderrLines.push(text);
		});

		const finish = () => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(drainTimer);
			stdoutLines.flush();
			stderrLines.flush();
			resolve({
				stdout,
				stderr,
				exitCode,
				killed,
				duration: Date.now() - startTime,
				usage: usage.summary()
			});
		};

		childProcess.on('error', (error) => {
			settled = true;
			clearTimeout(drainTimer);
			reject(error);
		});

		childProcess.on('exit', (code) => {
			exitCode = code;
			drainTimer = setTimeout(finish, STDIO_DRAIN_GRACE_MS);
		});

		childProcess.on('close', (code) => {
			exitCode = exitCode ?? code;
			finish();
		});

		if (options.signal) {
			if (options.signal.aborted) {
				kill();
			} else {
				options.signal.addEventListener('abort', kill, { once: true });
			}
		}
	});

	return { promise, kill };
}
