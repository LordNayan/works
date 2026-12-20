import { Octokit, RequestError } from 'octokit';
import _sodium from 'libsodium-wrappers';
import type {
	GitHubWorkflow,
	GitHubPublicKey,
	GitHubActionSecret,
	GitHubActionSecretTime,
	GitHubActionSecretWrite,
	GitHubActionVariable,
	GitHubCommitStatus
} from './types.js';
import { ACTIVE_WORKFLOW_NAMES, ACTIVE_WORKFLOW_FILES } from './types.js';

/** A commit status read that does not answer by then fails (the caller tries again later). */
const COMMIT_STATUS_TIMEOUT_MS = 20_000;

function isDeploymentWorkflow(workflow: GitHubWorkflow): boolean {
	const listedByName = ACTIVE_WORKFLOW_NAMES.includes(workflow.name as (typeof ACTIVE_WORKFLOW_NAMES)[number]);
	const listedByFile = ACTIVE_WORKFLOW_FILES.includes(workflow.path as (typeof ACTIVE_WORKFLOW_FILES)[number]);
	return listedByName || listedByFile;
}

export class GitHubActionsService {
	private createOctokit(token: string, baseUrl?: string): Octokit {
		return new Octokit({
			auth: token,
			baseUrl: baseUrl || 'https://api.github.com'
		});
	}

	/**
	 * A client with no built-in waiting: on a rate limit the default client sleeps until the quota resets (up to
	 * an hour) and retries; a caller polling a status would rather hear the 403/429 now and look again later.
	 */
	private createStatusOctokit(token: string, baseUrl?: string): Octokit {
		return new Octokit({
			auth: token,
			baseUrl: baseUrl || 'https://api.github.com',
			throttle: { enabled: false },
			retry: { enabled: false }
		});
	}

	async getRepositoryPublicKey(
		owner: string,
		repo: string,
		token: string,
		baseUrl?: string
	): Promise<GitHubPublicKey> {
		const octokit = this.createOctokit(token, baseUrl);
		const { data } = await octokit.rest.actions.getRepoPublicKey({ owner, repo });
		return { key_id: data.key_id, key: data.key };
	}

	async getActionSecret(
		owner: string,
		repo: string,
		secretName: string,
		token: string,
		baseUrl?: string
	): Promise<GitHubActionSecret | null> {
		const octokit = this.createOctokit(token, baseUrl);

		try {
			const { data } = await octokit.rest.actions.getRepoSecret({
				owner,
				repo,
				secret_name: secretName
			});
			return data;
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) {
				return null;
			}
			throw err;
		}
	}

	/**
	 * Every Actions secret of the repository, with when it was last set: one REST read per 100 secrets. Names and
	 * times only: GitHub never returns a value.
	 */
	async listActionSecrets(
		owner: string,
		repo: string,
		token: string,
		baseUrl?: string
	): Promise<GitHubActionSecretTime[]> {
		const octokit = this.createOctokit(token, baseUrl);
		const secrets = await octokit.paginate(octokit.rest.actions.listRepoSecrets, { owner, repo, per_page: 100 });
		return secrets.map((secret) => ({ name: secret.name, updatedAt: secret.updated_at }));
	}

	/** Every Actions variable of the repository with its value: one REST read per 30 variables (GitHub's maximum). */
	async listActionVariables(
		owner: string,
		repo: string,
		token: string,
		baseUrl?: string
	): Promise<GitHubActionVariable[]> {
		const octokit = this.createOctokit(token, baseUrl);
		const variables = await octokit.paginate(octokit.rest.actions.listRepoVariables, { owner, repo, per_page: 30 });
		return variables.map((variable) => ({ name: variable.name, value: variable.value }));
	}

	/**
	 * The newest status of `context` on the commit `ref` names (a branch, a tag or a sha), from GitHub's combined
	 * status: one REST read. `null` when the commit has no status of that context, or the ref does not exist (404).
	 */
	async getCommitStatus(
		owner: string,
		repo: string,
		ref: string,
		context: string,
		token: string,
		baseUrl?: string
	): Promise<GitHubCommitStatus | null> {
		const octokit = this.createStatusOctokit(token, baseUrl);

		try {
			const { data } = await octokit.rest.repos.getCombinedStatusForRef({
				owner,
				repo,
				ref,
				per_page: 100,
				request: { signal: AbortSignal.timeout(COMMIT_STATUS_TIMEOUT_MS) }
			});
			const status = (data.statuses ?? []).find((s) => s.context === context);
			if (!status) {
				return null;
			}
			return {
				state: status.state as GitHubCommitStatus['state'],
				description: status.description ?? null,
				updatedAt: status.updated_at ?? null
			};
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) {
				return null;
			}
			throw err;
		}
	}

	/** Answers with GitHub's own clock, so a caller can later tell this write from one made after it. */
	async setActionSecret(
		data: { key: string; value: string; repo: string; owner: string },
		publicKey: GitHubPublicKey,
		token: string,
		baseUrl?: string
	): Promise<GitHubActionSecretWrite> {
		// Security: validate secret name against GitHub's naming rules before calling API
		if (!/^[A-Z_][A-Z0-9_]{0,254}$/.test(data.key) || data.key.startsWith('GITHUB_')) {
			throw new Error(
				`Invalid secret name "${data.key}": must be 1-255 characters, contain only uppercase letters, digits, and underscores, start with a letter or underscore, and must not begin with "GITHUB_".`
			);
		}

		const octokit = this.createOctokit(token, baseUrl);

		await _sodium.ready;
		const binkey = _sodium.from_base64(publicKey.key, _sodium.base64_variants.ORIGINAL);
		const binsec = _sodium.from_string(data.value);
		const encryptedBytes = _sodium.crypto_box_seal(binsec, binkey);

		const response = await octokit.rest.actions.createOrUpdateRepoSecret({
			owner: data.owner,
			repo: data.repo,
			secret_name: data.key,
			encrypted_value: _sodium.to_base64(encryptedBytes, _sodium.base64_variants.ORIGINAL),
			key_id: publicKey.key_id
		});
		return { respondedAt: response.headers.date ?? null };
	}

	/**
	 * Delete a repository Actions secret. Idempotent: `true` when a secret was deleted, `false` when the
	 * repository had none by that name (GitHub's 404). Any other failure throws.
	 */
	async deleteActionSecret(
		data: { key: string; repo: string; owner: string },
		token: string,
		baseUrl?: string
	): Promise<boolean> {
		if (!/^[A-Z_][A-Z0-9_]{0,254}$/.test(data.key) || data.key.startsWith('GITHUB_')) {
			throw new Error(
				`Invalid secret name "${data.key}": must be 1-255 characters, contain only uppercase letters, digits, and underscores, start with a letter or underscore, and must not begin with "GITHUB_".`
			);
		}

		const octokit = this.createOctokit(token, baseUrl);

		try {
			await octokit.rest.actions.deleteRepoSecret({
				owner: data.owner,
				repo: data.repo,
				secret_name: data.key
			});
			return true;
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) {
				return false;
			}
			throw err;
		}
	}

	/**
	 * Create or update a repository Actions variable. GitHub has no call that does both: an update is tried first,
	 * and a create when there is no such variable. `exists: false` (the caller just listed them) creates first, which
	 * saves the failed update.
	 */
	async setActionVariable(
		data: { key: string; value: string; repo: string; owner: string; exists?: boolean },
		token: string,
		baseUrl?: string
	): Promise<void> {
		// Security: validate variable name against GitHub's naming rules before calling API
		if (!/^[A-Z_][A-Z0-9_]{0,254}$/.test(data.key) || data.key.startsWith('GITHUB_')) {
			throw new Error(
				`Invalid variable name "${data.key}": must be 1-255 characters, contain only uppercase letters, digits, and underscores, start with a letter or underscore, and must not begin with "GITHUB_".`
			);
		}

		const octokit = this.createOctokit(token, baseUrl);
		const variable = { owner: data.owner, repo: data.repo, name: data.key, value: data.value };

		if (data.exists === false) {
			try {
				// One try: the client would repeat a 409 (someone created it since) for 14 seconds.
				await octokit.rest.actions.createRepoVariable({ ...variable, request: { retries: 0 } });
				return;
			} catch {
				// The update below settles it.
			}
		}

		try {
			await octokit.rest.actions.updateRepoVariable(variable);
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) {
				await octokit.rest.actions.createRepoVariable(variable);
			} else {
				throw err;
			}
		}
	}

	/**
	 * Delete a repository Actions variable. Idempotent: `true` when a variable was deleted, `false` when the
	 * repository had none by that name (GitHub's 404). Any other failure throws.
	 */
	async deleteActionVariable(
		data: { key: string; repo: string; owner: string },
		token: string,
		baseUrl?: string
	): Promise<boolean> {
		if (!/^[A-Z_][A-Z0-9_]{0,254}$/.test(data.key) || data.key.startsWith('GITHUB_')) {
			throw new Error(
				`Invalid variable name "${data.key}": must be 1-255 characters, contain only uppercase letters, digits, and underscores, start with a letter or underscore, and must not begin with "GITHUB_".`
			);
		}

		const octokit = this.createOctokit(token, baseUrl);

		try {
			await octokit.rest.actions.deleteRepoVariable({
				owner: data.owner,
				repo: data.repo,
				name: data.key
			});
			return true;
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) {
				return false;
			}
			throw err;
		}
	}

	async listWorkflows(owner: string, repo: string, token: string, baseUrl?: string): Promise<GitHubWorkflow[]> {
		const octokit = this.createOctokit(token, baseUrl);
		const { data } = await octokit.rest.actions.listRepoWorkflows({ owner, repo });

		return data.workflows.map((w) => ({
			id: w.id,
			name: w.name,
			path: w.path,
			state: w.state as GitHubWorkflow['state']
		}));
	}

	async enableWorkflow(
		owner: string,
		repo: string,
		workflowId: number,
		token: string,
		baseUrl?: string
	): Promise<void> {
		const octokit = this.createOctokit(token, baseUrl);
		await octokit.rest.actions.enableWorkflow({ owner, repo, workflow_id: workflowId });
	}

	async disableWorkflow(
		owner: string,
		repo: string,
		workflowId: number,
		token: string,
		baseUrl?: string
	): Promise<void> {
		const octokit = this.createOctokit(token, baseUrl);
		await octokit.rest.actions.disableWorkflow({ owner, repo, workflow_id: workflowId });
	}

	/**
	 * Enables deployment workflows and disables all others.
	 * Uses predefined workflow names/files from ACTIVE_WORKFLOW_NAMES and ACTIVE_WORKFLOW_FILES.
	 */
	async enableDeploymentWorkflows(
		owner: string,
		repo: string,
		token: string,
		baseUrl?: string,
		withDelay: boolean = true
	): Promise<void> {
		const octokit = this.createOctokit(token, baseUrl);

		if (withDelay) {
			await new Promise((resolve) => setTimeout(resolve, 7000));
		}

		await Promise.allSettled([
			octokit.rest.actions.setAllowedActionsRepository({
				owner,
				repo,
				github_owned_allowed: true
			}),
			octokit.rest.actions.setGithubActionsPermissionsRepository({
				owner,
				repo,
				enabled: true,
				allowed_actions: 'all'
			})
		]);

		const workflows = await this.listWorkflows(owner, repo, token, baseUrl);

		// Only a workflow in the wrong state gets a call: on a redeploy most are already right, and each call
		// counts against the member's GitHub quota.
		const promises: Promise<void>[] = [];
		for (const workflow of workflows) {
			const keepEnabled = isDeploymentWorkflow(workflow);
			const isEnabled = workflow.state === 'active';
			if (keepEnabled && !isEnabled) {
				promises.push(this.enableWorkflow(owner, repo, workflow.id, token, baseUrl));
			}
			if (!keepEnabled && isEnabled) {
				promises.push(this.disableWorkflow(owner, repo, workflow.id, token, baseUrl));
			}
		}

		await Promise.allSettled(promises);
	}

	async dispatchWorkflow(
		data: {
			workflow: string;
			inputs?: Record<string, unknown>;
			branch: string;
			owner: string;
			repo: string;
		},
		token: string,
		baseUrl?: string
	): Promise<void> {
		const octokit = this.createOctokit(token, baseUrl);

		await octokit.rest.actions.createWorkflowDispatch({
			workflow_id: data.workflow,
			inputs: data.inputs,
			ref: data.branch,
			owner: data.owner,
			repo: data.repo
		});
	}
}
