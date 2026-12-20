/**
 * APW-15 T4 — the descriptor of a target, the targets of today and the driver of
 * a plugin that declares none (plan §4.1; ACC-15-03, FR-4, FR-6).
 *
 * The legacy driver's plan of every render input recorded by T2 is that render
 * input, byte for byte. The records are only read here.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP_DEPLOY_TARGET_CHOICES } from '@ever-works/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	isAppTargetDescriptor,
	isAppTargetDriver,
	type AppRenderInput,
	type AppTargetDescriptor,
	type IAppTargetDriver,
	type IDeploymentPlugin
} from '../../contracts/capabilities/index.js';
import {
	BUILT_IN_APP_TARGETS,
	legacyClusterDriver,
	legacyClusterTarget,
	MANAGED_TIER_APP_TARGET,
	MANAGED_TIER_CAPABILITY,
	OWN_CLUSTER_APP_TARGET,
	toAppDeployInput
} from '../index.js';

// Vitest runs from the package (see vitest.config.ts), so the records resolve off the cwd.
const RECORDS = resolve(process.cwd(), '../plugins/k8s/src/app/__tests__/fixtures/today');

const recorded = readdirSync(RECORDS)
	.filter((file) => file.endsWith('.input.json'))
	.sort()
	.map((file) => {
		const text = readFileSync(join(RECORDS, file), 'utf8').replace(/\r\n/g, '\n');
		return { name: file.replace(/\.input\.json$/, ''), text, input: JSON.parse(text) as AppRenderInput };
	});

const EDGE: AppTargetDescriptor = {
	choice: 'test-edge-target',
	kind: 'edge-cloud',
	cloudId: 'test-cloud',
	operatedBy: 'customer',
	access: 'cloud-account',
	takes: ['package']
};

describe('the targets of today (APW-15 T4)', () => {
	it('are the deployable values of the one list, in its order, each complete and frozen', () => {
		const listed: readonly string[] = APP_DEPLOY_TARGET_CHOICES;
		expect(BUILT_IN_APP_TARGETS.map((target) => target.choice)).toEqual(
			listed.filter((choice) => choice !== 'none')
		);
		for (const target of BUILT_IN_APP_TARGETS) {
			expect(isAppTargetDescriptor(target)).toBe(true);
			expect(Object.isFrozen(target)).toBe(true);
			expect(Object.isFrozen(target.takes)).toBe(true);
		}
	});

	it('say who operates each one and what it needs', () => {
		expect(OWN_CLUSTER_APP_TARGET).toEqual({
			choice: 'your-cluster',
			kind: 'kubernetes',
			operatedBy: 'customer',
			access: 'cluster-credential',
			takes: ['render-input']
		});
		expect(MANAGED_TIER_APP_TARGET).toEqual({
			choice: 'ever-works-apps',
			kind: 'kubernetes',
			operatedBy: 'platform',
			access: 'platform-tier',
			takes: ['render-input']
		});
	});

	it('are given to a plugin of today by the capabilities it declares', () => {
		expect(legacyClusterTarget([])).toBe(OWN_CLUSTER_APP_TARGET);
		expect(legacyClusterTarget(['deployment', 'app-dependency'])).toBe(OWN_CLUSTER_APP_TARGET);
		expect(legacyClusterTarget(['deployment', MANAGED_TIER_CAPABILITY, 'app-dependency'])).toBe(
			MANAGED_TIER_APP_TARGET
		);
	});
});

describe('a descriptor and a driver are checked before they are used', () => {
	it('accepts a complete descriptor of a made-up target', () => {
		expect(isAppTargetDescriptor(EDGE)).toBe(true);
		expect(isAppTargetDriver({ targets: [EDGE] })).toBe(true);
	});

	it.each([
		['no choice', { ...EDGE, choice: '' }],
		['a padded choice', { ...EDGE, choice: ' test-edge-target' }],
		['an unknown kind', { ...EDGE, kind: 'mainframe' }],
		['an unknown operator', { ...EDGE, operatedBy: 'somebody' }],
		['an unknown access', { ...EDGE, access: 'password' }],
		['no input', { ...EDGE, takes: [] }],
		['an unknown input', { ...EDGE, takes: ['zip'] }],
		['an empty cloud', { ...EDGE, cloudId: '' }]
	])('refuses a descriptor with %s', (_case, value) => {
		expect(isAppTargetDescriptor(value)).toBe(false);
		expect(isAppTargetDriver({ targets: [EDGE, value] })).toBe(false);
	});

	it('refuses a driver without targets or with a plan that is not a function', () => {
		expect(isAppTargetDriver(null)).toBe(false);
		expect(isAppTargetDriver({ targets: [] })).toBe(false);
		expect(isAppTargetDriver({ targets: [EDGE], plan: 'yes' })).toBe(false);
	});

	it('is an optional member of a deployment plugin', () => {
		expectTypeOf<IDeploymentPlugin['appDriver']>().toEqualTypeOf<IAppTargetDriver | undefined>();
	});
});

describe('the legacy cluster driver (APW-15 T4)', () => {
	it('serves the one target it is given', () => {
		const driver = legacyClusterDriver(OWN_CLUSTER_APP_TARGET);
		expect(driver.targets).toEqual([OWN_CLUSTER_APP_TARGET]);
		expect(isAppTargetDriver(driver)).toBe(true);
		expect(() => legacyClusterDriver(EDGE)).toThrow(/Kubernetes target that takes render input/);
	});

	it('reads every recorded case of plan §10.1', () => {
		expect(recorded).toHaveLength(22);
	});

	it.each(recorded.map((item) => [item.name, item]))(
		'%s: its plan lists the recorded render input, deep-equal and byte-equal',
		async (_name, { text, input }) => {
			const target = legacyClusterTarget(input.ref.target === 'ever-works-apps' ? [MANAGED_TIER_CAPABILITY] : []);
			const part = await legacyClusterDriver(target).plan!(toAppDeployInput(input), { choice: target.choice });
			expect(part).toStrictEqual({ choice: input.ref.target, renderInput: input });
			expect(`${JSON.stringify(part.renderInput, null, '\t')}\n`).toBe(text);
		}
	);

	it('refuses a call for another target and a deploy input without a Kubernetes part', async () => {
		const driver = legacyClusterDriver(OWN_CLUSTER_APP_TARGET);
		const own = recorded.find(({ input }) => input.ref.target === 'your-cluster')!.input;
		const input = toAppDeployInput(own);
		await expect(driver.plan!(input, { choice: 'ever-works-apps' })).rejects.toThrow(/serves 'your-cluster' only/);
		const edge = { core: input.core, target: { kind: 'edge-cloud' as const, choice: 'your-cluster' } };
		await expect(driver.plan!(edge, { choice: 'your-cluster' })).rejects.toThrow(/Kubernetes part/);
	});
});
