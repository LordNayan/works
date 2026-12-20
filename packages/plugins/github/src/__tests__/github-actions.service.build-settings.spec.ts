import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import _sodium from 'libsodium-wrappers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GitHubActionsService } from '../github-actions.service.js';

/**
 * Against the REAL `octokit` client and a local server, because what matters here is the number of requests a
 * deploy makes: one list call instead of one write per secret or variable.
 */

const OWNER = 'ever-works';
const REPO = 'awesome-crm-website';
const TOKEN = 'token';
const ACTIONS = `/repos/${OWNER}/${REPO}/actions`;

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };

describe('GitHubActionsService: the build settings of a website repository', () => {
	let server: Server;
	let baseUrl = '';
	let requests: string[] = [];
	let answer: (method: string, url: URL) => Answer;
	const svc = new GitHubActionsService();

	beforeAll(async () => {
		server = createServer((request, response) => {
			const url = new URL(request.url ?? '/', baseUrl);
			requests.push(`${request.method} ${url.pathname}${url.search}`);
			const { status, body, headers } = answer(request.method ?? 'GET', url);
			response.writeHead(status, { 'content-type': 'application/json', ...headers });
			response.end(body === undefined ? undefined : JSON.stringify(body));
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	beforeEach(() => {
		requests = [];
	});

	afterAll(async () => {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it('lists every secret with when it was set, in one request', async () => {
		answer = () => ({
			status: 200,
			body: {
				total_count: 2,
				secrets: [
					{ name: 'WORK_ID', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-19T10:00:00Z' },
					{ name: 'K8S_TOKEN', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-18T10:00:00Z' }
				]
			}
		});

		await expect(svc.listActionSecrets(OWNER, REPO, TOKEN, baseUrl)).resolves.toEqual([
			{ name: 'WORK_ID', updatedAt: '2026-12-19T10:00:00Z' },
			{ name: 'K8S_TOKEN', updatedAt: '2026-12-18T10:00:00Z' }
		]);
		expect(requests).toEqual([`GET ${ACTIONS}/secrets?per_page=100`]);
	});

	it('reads the next page when the repository has more variables than one page holds', async () => {
		answer = (_method, url) => {
			const second = url.searchParams.get('page') === '2';
			return {
				status: 200,
				body: {
					total_count: 2,
					variables: [
						second ? { name: 'SITE_URL', value: 'https://crm.example.com' } : { name: 'A', value: '1' }
					]
				},
				headers: second ? {} : { link: `<${baseUrl}${ACTIONS}/variables?per_page=30&page=2>; rel="next"` }
			};
		};

		await expect(svc.listActionVariables(OWNER, REPO, TOKEN, baseUrl)).resolves.toEqual([
			{ name: 'A', value: '1' },
			{ name: 'SITE_URL', value: 'https://crm.example.com' }
		]);
		expect(requests).toHaveLength(2);
	});

	it("answers a secret write with GitHub's own clock", async () => {
		await _sodium.ready;
		const key = _sodium.to_base64(_sodium.crypto_box_keypair().publicKey, _sodium.base64_variants.ORIGINAL);
		answer = () => ({ status: 204, headers: { date: 'Sun, 20 Dec 2026 10:00:00 GMT' } });

		await expect(
			svc.setActionSecret(
				{ key: 'WORK_ID', value: 'work-1', owner: OWNER, repo: REPO },
				{ key_id: 'k1', key },
				TOKEN,
				baseUrl
			)
		).resolves.toEqual({ respondedAt: 'Sun, 20 Dec 2026 10:00:00 GMT' });
		expect(requests).toEqual([`PUT ${ACTIONS}/secrets/WORK_ID`]);
	});

	describe('setActionVariable', () => {
		const variable = { key: 'SITE_URL', value: 'https://crm.example.com', owner: OWNER, repo: REPO };

		it('creates a variable the caller just saw missing without trying an update first', async () => {
			answer = () => ({ status: 201, body: {} });
			await svc.setActionVariable({ ...variable, exists: false }, TOKEN, baseUrl);
			expect(requests).toEqual([`POST ${ACTIONS}/variables`]);
		});

		it('updates it when someone created it since', async () => {
			answer = (method) =>
				method === 'POST' ? { status: 409, body: { message: 'Already exists' } } : { status: 204 };
			await svc.setActionVariable({ ...variable, exists: false }, TOKEN, baseUrl);
			expect(requests).toEqual([`POST ${ACTIONS}/variables`, `PATCH ${ACTIONS}/variables/SITE_URL`]);
		});

		it('tries the update first when the caller does not know', async () => {
			answer = (method) =>
				method === 'PATCH' ? { status: 404, body: { message: 'Not Found' } } : { status: 201, body: {} };
			await svc.setActionVariable(variable, TOKEN, baseUrl);
			expect(requests).toEqual([`PATCH ${ACTIONS}/variables/SITE_URL`, `POST ${ACTIONS}/variables`]);
		});
	});
});
