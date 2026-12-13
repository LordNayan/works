import * as os from 'os';
import * as path from 'path';

/**
 * Step IDs for the OpenCode pipeline.
 * All steps run sequentially (non-parallelizable).
 */
export type OpenCodeStepId =
	'setup-opencode' | 'prepare-context' | 'generate-items' | 'collect-results' | 'capture-screenshots' | 'cleanup';

/**
 * All step IDs as an array for iteration
 */
export const OPENCODE_STEP_IDS: readonly OpenCodeStepId[] = [
	'setup-opencode',
	'prepare-context',
	'generate-items',
	'collect-results',
	'capture-screenshots',
	'cleanup'
] as const;

/**
 * Type guard for OpenCodeStepId
 */
export function isOpenCodeStepId(value: string): value is OpenCodeStepId {
	return (OPENCODE_STEP_IDS as readonly string[]).includes(value);
}

/**
 * Base temporary work for all OpenCode operations
 */
// Forward-slash form so downstream `path.posix.join` calls don't treat the
// drive letter as relative on Windows. Node accepts `/` on Windows for FS ops.
export const BASE_TEMP_DIR = path.join(os.tmpdir(), 'opencode-generator').replace(/\\/g, '/');

/**
 * GitHub repository for OpenCode CLI distribution. The project moved from `sst/opencode`
 * to `anomalyco/opencode`; the old paths only answer with 301 redirects
 * (https://github.com/anomalyco/opencode, checked 2026-11-05). Release assets are served from
 * github.com / release-assets.githubusercontent.com, which the binary-manager host allow-list
 * already covers.
 */
export const OPENCODE_GITHUB_REPO = 'anomalyco/opencode';

/**
 * Default CLI version to download: v2.5.1, the GitHub "Latest" release of anomalyco/opencode
 * (2026-12-09; https://github.com/anomalyco/opencode/releases/tag/v2.5.1). v2 is now the
 * mainline: the official `install` script at that tag installs `@opencode/cli`, and the v1 line
 * stopped at v1.19.6 (2026-11-17). The CLI archive names the binary manager picks
 * (`opencode-{darwin-arm64,darwin-x64}.zip`, `opencode-linux-{arm64,x64}[-musl].tar.gz`) are
 * unchanged since v1.0.223, each still holds a single `opencode` executable at its root
 * (packages/cli/script/pack.ts and .github/release/sign-cli-macos.sh at v2.5.1), and every asset
 * carries a sha256 digest.
 */
export const DEFAULT_CLI_VERSION = 'v2.5.1';

/**
 * First OpenCode major whose `run` talks to a server: without `--standalone` it attaches to a
 * shared background service when one is running, which holds its own config and provider
 * credentials. v2 also reads the `websearch` config key. See {@link isOpenCodeV2OrLater}.
 */
export const OPENCODE_SERVER_MAJOR = 2;

/**
 * True when `version` (a `v`-prefixed or bare semver tag) is OpenCode v2 or later. Unparseable
 * values count as v1, so the v2-only flag and config key are never sent to a binary that may
 * reject them.
 *
 * Later majors (v3+) deliberately keep the v2 treatment: dropping `--standalone` would attach the
 * run to a shared background service with its own config and key. The pin only moves in a
 * reviewed change, and that change must re-check `run`'s flags and the config schema against the
 * new tag's source, as the move to v2.5.1 did.
 */
export function isOpenCodeV2OrLater(version: string | undefined): boolean {
	const match = /^v?(\d+)\./u.exec(version ?? '');
	return match ? Number(match[1]) >= OPENCODE_SERVER_MAJOR : false;
}

/**
 * Maximum stdout/stderr buffer size (10MB) to prevent OOM
 */
export const MAX_BUFFER_SIZE = 10 * 1024 * 1024;

/**
 * Timeout for SIGKILL after SIGTERM (5 seconds)
 */
export const KILL_TIMEOUT_MS = 5000;
