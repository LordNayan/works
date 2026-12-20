import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same stub as the other suites here: the service imports libsodium for secret encryption, which this test never uses.
vi.mock('libsodium-wrappers', () => ({
	default: {
		ready: Promise.resolve(),
		from_base64: vi.fn(),
		crypto_box_seal: vi.fn(),
		to_base64: vi.fn()
	}
}));

import { GitHubActionsService } from '../github-actions.service.js';
import type { GitHubWorkflow } from '../types.js';

/**
 * `enableDeploymentWorkflows` keeps the deploy workflows of every provider enabled and disables the rest.
 *
 * Regression (production, 2026-11-22): the Cloudflare Workers provider dispatches `deploy_cloudflare.yaml`, which
 * was missing from the allowlist, so each deploy disabled that workflow and its own dispatch then failed with
 * "Cannot trigger a 'workflow_dispatch' on a disabled workflow".
 */

const OWNER = 'ever-works';
const REPO = 'awesome-crm-website';
const TOKEN = 'token';

type WorkflowState = GitHubWorkflow['state'];

const workflow = (id: number, name: string, path: string, state: WorkflowState = 'active'): GitHubWorkflow => ({
	id,
	name,
	path,
	state
});

const allWorkflows = (states: Record<number, WorkflowState> = {}): GitHubWorkflow[] => [
	workflow(1, 'CI', '.github/workflows/ci.yml', states[1]),
	workflow(2, 'Cloudflare deployment', '.github/workflows/deploy_cloudflare.yaml', states[2]),
	workflow(3, 'Kubernetes Deployment', '.github/workflows/deploy_k8s.yaml', states[3]),
	workflow(4, 'Production deployment', '.github/workflows/deploy_prod.yaml', states[4]),
	workflow(5, 'Vercel Deployment', '.github/workflows/deploy_vercel.yaml', states[5]),
	workflow(6, 'k8s-build', '.github/workflows/k8s-build.yml', states[6]),
	workflow(7, 'Lighthouse CI', '.github/workflows/lighthouse.yml', states[7])
];

describe('GitHubActionsService.enableDeploymentWorkflows', () => {
	let svc: GitHubActionsService;
	let enabled: number[];
	let disabled: number[];
	let listWorkflows: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		svc = new GitHubActionsService();
		enabled = [];
		disabled = [];
		const octokit = {
			rest: {
				actions: {
					setAllowedActionsRepository: vi.fn().mockResolvedValue({}),
					setGithubActionsPermissionsRepository: vi.fn().mockResolvedValue({})
				}
			}
		};
		vi.spyOn(svc as unknown as { createOctokit: () => unknown }, 'createOctokit').mockReturnValue(octokit);
		listWorkflows = vi.spyOn(svc, 'listWorkflows').mockResolvedValue(allWorkflows());
		vi.spyOn(svc, 'enableWorkflow').mockImplementation(async (_o, _r, id) => {
			enabled.push(id as number);
		});
		vi.spyOn(svc, 'disableWorkflow').mockImplementation(async (_o, _r, id) => {
			disabled.push(id as number);
		});
	});

	it('never disables the Cloudflare deploy workflow', async () => {
		await svc.enableDeploymentWorkflows(OWNER, REPO, TOKEN, undefined, false);

		expect(disabled).not.toContain(2);
	});

	it('turns the Cloudflare deploy workflow back on when an earlier deploy disabled it', async () => {
		listWorkflows.mockResolvedValue(allWorkflows({ 2: 'disabled_manually' }));

		await svc.enableDeploymentWorkflows(OWNER, REPO, TOKEN, undefined, false);

		expect(enabled).toEqual([2]);
		expect(disabled).not.toContain(2);
	});

	it('turns on the provider deploy workflows that are off and turns off the other workflows that are on', async () => {
		listWorkflows.mockResolvedValue(
			allWorkflows({ 2: 'disabled_manually', 4: 'disabled_inactivity', 6: 'disabled_manually' })
		);

		await svc.enableDeploymentWorkflows(OWNER, REPO, TOKEN, undefined, false);

		expect(enabled.sort()).toEqual([2, 4]);
		expect(disabled.sort()).toEqual([1, 7]);
	});

	it('makes no workflow call on a redeploy where every workflow is already in its state', async () => {
		listWorkflows.mockResolvedValue(
			allWorkflows({ 1: 'disabled_manually', 6: 'disabled_manually', 7: 'disabled_inactivity' })
		);

		await svc.enableDeploymentWorkflows(OWNER, REPO, TOKEN, undefined, false);

		expect(enabled).toEqual([]);
		expect(disabled).toEqual([]);
	});
});
