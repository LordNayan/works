import { spawn, type ChildProcess } from 'child_process';
import * as os from 'os';
import { MAX_BUFFER_SIZE, KILL_TIMEOUT_MS, isOpenCodeV2OrLater } from '../types.js';
import { OpenCodeUsageCollector, type OpenCodeRunUsage } from './usage-collector.js';

export interface ExecuteOptions {
	readonly binaryPath: string;
	readonly prompt: string;
	readonly cwd: string;
	readonly env: Record<string, string>;
	readonly model?: string;
	/** The CLI version the binary was resolved for; selects the v2-only `--standalone` flag. */
	readonly cliVersion?: string;
	readonly signal?: AbortSignal;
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
	 * Tokens and cost summed from the run's `step_finish` events (see `usage-collector.ts`); `undefined` when the
	 * run printed no step event. Collected from every stdout line, independent of `onStdoutLine` and of the
	 * `stdout` buffer cap.
	 */
	readonly usage?: OpenCodeRunUsage;
}

/**
 * `opencode run` arguments. Checked against the pinned tag, anomalyco/opencode v2.5.1:
 * `packages/cli/src/commands/commands.ts:420-471` (`run`: variadic `message`, `--model/-m provider/model#variant`,
 * `--format default|json`) and `:15-20` (`--standalone`, one of the server flags `run` takes at `:422`).
 *
 * From v2 on, `run` without `--standalone` attaches to the user's shared background service when one is up
 * (`packages/cli/src/services/server-connection.ts:51-60`), and that server keeps its own config and provider
 * credentials. `--standalone` starts a private server that inherits this process's environment
 * (`packages/cli/src/services/standalone.ts:17-31`, `extendEnv: true`), so the per-run
 * `OPENCODE_CONFIG_CONTENT` and provider key are the ones in force; upstream's own CI example uses it for the same
 * reason (`services/site/src/docs/content/cli/commands.mdx:18-30`). v1 has no such flag, so it is only sent to v2+.
 */
export function buildRunArgs(options: Pick<ExecuteOptions, 'prompt' | 'model' | 'cliVersion'>): string[] {
	const args: string[] = ['run'];
	if (isOpenCodeV2OrLater(options.cliVersion)) {
		args.push('--standalone');
	}
	args.push('--format', 'json');

	if (options.model) {
		args.push('--model', options.model);
	}

	args.push(options.prompt);
	return args;
}

export function executeOpenCode(options: ExecuteOptions): {
	promise: Promise<ExecuteResult>;
	kill: () => void;
} {
	let childProcess: ChildProcess | null = null;
	let killed = false;

	const kill = () => {
		if (!childProcess || killed) return;
		killed = true;
		childProcess.kill('SIGTERM');

		const killTimer = setTimeout(() => {
			if (childProcess && !childProcess.killed) {
				childProcess.kill('SIGKILL');
			}
		}, KILL_TIMEOUT_MS);

		childProcess.on('exit', () => clearTimeout(killTimer));
	};

	const promise = new Promise<ExecuteResult>((resolve, reject) => {
		const startTime = Date.now();
		const args = buildRunArgs(options);
		const usage = new OpenCodeUsageCollector();
		const onStdoutLine = (line: string) => {
			usage.consume(line);
			options.onStdoutLine?.(line);
		};

		const passthroughEnvKeys = [
			'HTTP_PROXY',
			'HTTPS_PROXY',
			'ALL_PROXY',
			'NO_PROXY',
			'SSL_CERT_FILE',
			'SSL_CERT_DIR',
			'NODE_EXTRA_CA_CERTS'
		] as const;

		const env: Record<string, string> = {
			PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
			HOME: process.env.HOME ?? os.homedir(),
			TMPDIR: process.env.TMPDIR ?? os.tmpdir(),
			OPENCODE_DISABLE_AUTOUPDATE: '1'
		};
		for (const key of passthroughEnvKeys) {
			const value = process.env[key];
			if (value) {
				env[key] = value;
			}
		}
		Object.assign(env, options.env);

		childProcess = spawn(options.binaryPath, args, {
			cwd: options.cwd,
			env,
			stdio: ['ignore', 'pipe', 'pipe']
		});

		let stdout = '';
		let stderr = '';
		// M-25: cap the un-newlined remainder. See claude-code/process-runner.ts.
		const MAX_REMAINDER_BYTES = 1024 * 1024;
		let stdoutRemainder = '';
		let stderrRemainder = '';

		childProcess.stdout?.on('data', (chunk: Buffer) => {
			const text = chunk.toString('utf-8');
			if (stdout.length < MAX_BUFFER_SIZE) {
				stdout += text;
				if (stdout.length > MAX_BUFFER_SIZE) {
					stdout = stdout.slice(0, MAX_BUFFER_SIZE);
				}
			}

			const combined = stdoutRemainder + text;
			const lines = combined.split('\n');
			stdoutRemainder = lines.pop() ?? '';
			for (const line of lines) {
				if (line.trim()) {
					onStdoutLine(line);
				}
			}
			if (stdoutRemainder.length > MAX_REMAINDER_BYTES) {
				options.onStdoutLine?.(
					`[opencode: stdout line exceeded ${MAX_REMAINDER_BYTES} bytes without a newline; flushed]`
				);
				onStdoutLine(stdoutRemainder);
				stdoutRemainder = '';
			}
		});

		childProcess.stderr?.on('data', (chunk: Buffer) => {
			const text = chunk.toString('utf-8');
			if (stderr.length < MAX_BUFFER_SIZE) {
				stderr += text;
				if (stderr.length > MAX_BUFFER_SIZE) {
					stderr = stderr.slice(0, MAX_BUFFER_SIZE);
				}
			}

			const combined = stderrRemainder + text;
			const lines = combined.split('\n');
			stderrRemainder = lines.pop() ?? '';
			for (const line of lines) {
				if (line.trim()) {
					options.onStderrLine?.(line);
				}
			}
			if (stderrRemainder.length > MAX_REMAINDER_BYTES) {
				options.onStderrLine?.(
					`[opencode: stderr line exceeded ${MAX_REMAINDER_BYTES} bytes without a newline; flushed]`
				);
				options.onStderrLine?.(stderrRemainder);
				stderrRemainder = '';
			}
		});

		childProcess.on('error', reject);
		childProcess.on('exit', (code) => {
			if (stdoutRemainder?.trim()) {
				onStdoutLine(stdoutRemainder);
			}
			if (stderrRemainder?.trim()) {
				options.onStderrLine?.(stderrRemainder);
			}

			resolve({
				stdout,
				stderr,
				exitCode: code,
				killed,
				duration: Date.now() - startTime,
				usage: usage.summary()
			});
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
