/**
 * APW-15 — what the claim read finds, and how it reaches the render options (§4.6).
 *
 * The deployer's own spec drives the read through a whole run; this one pins the pure parts: which
 * claims an input renders, how a listed claim is read (the requested size, the class as the cluster
 * holds it), and that an unknown read leaves the render options exactly as they were.
 */
import { describe, expect, it } from 'vitest';
import type { AppRenderInput } from '@ever-works/plugin';

import {
	APP_VOLUME_STATE_TIMEOUT_MS,
	claimNamesOf,
	readAppVolumeState,
	storageClassNeedsClaimsFailure,
	volumeStateUnknownMessage,
	withVolumeState,
	type AppVolumeStateApi
} from '../app-volume-state';

type Json = Record<string, any>;

const input = (over: Json = {}): AppRenderInput =>
	({
		ref: { workId: 'w', namespace: 'ew-app-0000', target: 'your-cluster' },
		components: [
			{ name: 'web', volumes: [] },
			{ name: 'worker', volumes: [{ name: 'uploads', path: '/data', size: '5Gi', backup: true }] }
		],
		...over
	}) as unknown as AppRenderInput;

const apiAnswering = (answer: () => Promise<unknown[]>): AppVolumeStateApi & { calls: number } => {
	const api = {
		calls: 0,
		async listObjects<T>(): Promise<T[]> {
			api.calls += 1;
			return (await answer()) as T[];
		}
	};
	return api;
};

const request = (over: Json = {}) => ({
	input: input(),
	kubeconfig: 'kubeconfig',
	namespace: 'ew-app-0000',
	statusOf: (err: unknown) => ((err as { code?: number })?.code ?? null) as number | null,
	...over
});

describe('APW-15 — the claim read', () => {
	it('names one claim per declared volume, and none for a verification', () => {
		expect(claimNamesOf(input())).toEqual(['worker-uploads']);
		expect(claimNamesOf(input({ purpose: 'verification' }))).toEqual([]);
		expect(claimNamesOf(input({ components: [{ name: 'web', volumes: [] }] }))).toEqual([]);
	});

	it('does not call the cluster when no claim would be rendered', async () => {
		const api = apiAnswering(async () => []);
		const state = await readAppVolumeState(api, request({ input: input({ purpose: 'verification' }) }));
		expect(state).toEqual({ kind: 'not-needed' });
		expect(api.calls).toBe(0);
	});

	it('reads the requested size and the class as held, "" included, and skips a nameless claim', async () => {
		const api = apiAnswering(async () => [
			{
				metadata: { name: 'worker-uploads' },
				spec: { resources: { requests: { storage: '5Gi' } }, storageClassName: 'standard' },
				status: { capacity: { storage: '8Gi' } }
			},
			{
				metadata: { name: 'worker-old' },
				spec: { resources: { requests: { storage: '1Gi' } }, storageClassName: '' }
			},
			{ metadata: { name: 'worker-bare' }, spec: {} },
			{ metadata: {}, spec: { storageClassName: 'ignored' } }
		]);

		const state = await readAppVolumeState(api, request());

		expect(state).toEqual({
			kind: 'listed',
			sizes: { 'worker-uploads': '5Gi', 'worker-old': '1Gi', 'worker-bare': null },
			classes: { 'worker-uploads': 'standard', 'worker-old': '', 'worker-bare': null }
		});
	});

	it('tells a refusal, a timeout and any other failure apart', async () => {
		const forbidden = await readAppVolumeState(
			apiAnswering(async () => {
				throw Object.assign(new Error('forbidden'), { code: 403 });
			}),
			request()
		);
		expect(forbidden).toMatchObject({ kind: 'unknown', reason: 'forbidden' });

		const timedOut = await readAppVolumeState(
			apiAnswering(() => new Promise<never>(() => undefined)),
			request({ timeoutMs: 5 })
		);
		expect(timedOut).toMatchObject({ kind: 'unknown', reason: 'timeout' });

		const other = await readAppVolumeState(
			apiAnswering(async () => {
				throw new Error('socket hang up');
			}),
			request()
		);
		expect(other).toMatchObject({ kind: 'unknown', reason: 'other', detail: 'socket hang up' });
		expect(APP_VOLUME_STATE_TIMEOUT_MS).toBe(10_000);
	});

	it('adds both maps to the options for a listed read, and leaves them untouched otherwise', () => {
		const base = { storageClassName: 'fast-ssd' };
		expect(withVolumeState(base, { kind: 'listed', sizes: {}, classes: {} })).toEqual({
			storageClassName: 'fast-ssd',
			existingVolumes: {},
			existingVolumeClasses: {}
		});
		expect(withVolumeState(base, { kind: 'unknown', reason: 'timeout', detail: '' })).toBe(base);
		expect(withVolumeState(base, { kind: 'not-needed' })).toBe(base);
	});

	it('words the warning for each reason, with the detail after the sentence', () => {
		expect(volumeStateUnknownMessage('forbidden', '')).toBe(
			"The cluster credential may not list this app's volume claims, so volume sizes were not checked before this Deployment and no storage class was set on a volume."
		);
		expect(volumeStateUnknownMessage('timeout', 'no answer within 10 s')).toMatch(
			/^Listing this app's volume claims timed out, .+ \(no answer within 10 s\)$/
		);
		expect(volumeStateUnknownMessage('other', 'boom')).toMatch(/^This app's volume claims could not be listed, /);
	});

	it('names the existing code of each reason when a storage class makes the read necessary', () => {
		expect(storageClassNeedsClaimsFailure('forbidden', 'forbidden').code).toBe('apply_forbidden');
		expect(storageClassNeedsClaimsFailure('timeout', 'no answer within 10 s').code).toBe('cluster_unreachable');
		expect(storageClassNeedsClaimsFailure('other', 'boom').code).toBe('cluster_unreachable');
		expect(storageClassNeedsClaimsFailure('timeout', 'no answer within 10 s').message).toBe(
			"Listing this app's volume claims timed out (no answer within 10 s). The target names a storage class, so the claims must be read before a Deployment: a claim that already exists keeps the class it was created with. Nothing was changed, and a retry is safe."
		);
	});
});
