/**
 * APW-15 T3 — the types of the render input that moved to `@ever-works/contracts`.
 *
 * Each type the plugin re-exports by name is exactly the type of the contracts
 * package (lead condition b), the render input reads its neutral parts from
 * there, and the deploy target is the one union of `APP_DEPLOY_TARGETS` instead
 * of a second copy. These bind under `tsc -p tsconfig.specs.json` (the package's
 * `type-check`); the runtime assertions bind under `pnpm test` as well.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { APP_DEPLOY_TARGETS } from '@ever-works/contracts';
import type * as Contracts from '@ever-works/contracts';
import type {
	AppComponentInput,
	AppCronInput,
	AppDeployInput,
	AppDeployTarget,
	AppDeployTargetKind,
	AppEnvInput,
	AppHostsInput,
	AppImageInput,
	AppJobInput,
	AppPreviewInput,
	AppRenderInput,
	AppSmokeInput,
	EdgeCloudTargetPart,
	KubernetesTargetPart
} from '../capabilities/index.js';
import type * as Root from '../../index.js';

describe('the render input types that moved to @ever-works/contracts (APW-15 T3)', () => {
	it('re-exports each of them as exactly the contracts type', () => {
		expectTypeOf<AppComponentInput>().toEqualTypeOf<Contracts.AppComponentInput>();
		expectTypeOf<AppJobInput>().toEqualTypeOf<Contracts.AppJobInput>();
		expectTypeOf<AppCronInput>().toEqualTypeOf<Contracts.AppCronInput>();
		expectTypeOf<AppSmokeInput>().toEqualTypeOf<Contracts.AppSmokeInput>();
		expectTypeOf<AppEnvInput>().toEqualTypeOf<Contracts.AppEnvInput>();
		expectTypeOf<AppImageInput>().toEqualTypeOf<Contracts.AppImageInput>();
		expectTypeOf<AppHostsInput>().toEqualTypeOf<Contracts.AppHostsInput>();
		expectTypeOf<AppPreviewInput>().toEqualTypeOf<Contracts.AppPreviewInput>();
		expectTypeOf<AppDeployTarget>().toEqualTypeOf<Contracts.AppDeployTarget>();
	});

	it('reaches the package root as the same types', () => {
		expectTypeOf<Root.AppComponentInput>().toEqualTypeOf<Contracts.AppComponentInput>();
		expectTypeOf<Root.AppJobInput>().toEqualTypeOf<Contracts.AppJobInput>();
		expectTypeOf<Root.AppEnvInput>().toEqualTypeOf<Contracts.AppEnvInput>();
		expectTypeOf<Root.AppDeployTarget>().toEqualTypeOf<Contracts.AppDeployTarget>();
	});

	it('keeps the deploy target the three stored values (FR-4), from the one list', () => {
		expectTypeOf<AppDeployTarget>().toEqualTypeOf<(typeof APP_DEPLOY_TARGETS)[number]>();
		expect([...APP_DEPLOY_TARGETS]).toEqual(['none', 'your-cluster', 'ever-works-apps']);
	});

	it('builds the render input from the neutral types', () => {
		expectTypeOf<AppRenderInput['components']>().toEqualTypeOf<readonly Contracts.AppComponentInput[]>();
		expectTypeOf<AppRenderInput['jobs']>().toEqualTypeOf<readonly Contracts.AppJobInput[]>();
		expectTypeOf<AppRenderInput['cron']>().toEqualTypeOf<readonly Contracts.AppCronInput[]>();
		expectTypeOf<AppRenderInput['smoke']>().toEqualTypeOf<readonly Contracts.AppSmokeInput[]>();
		expectTypeOf<AppRenderInput['env']>().toEqualTypeOf<Contracts.AppEnvInput>();
		expectTypeOf<AppRenderInput['image']>().toEqualTypeOf<Contracts.AppImageInput>();
		expectTypeOf<AppRenderInput['hosts']>().toEqualTypeOf<Contracts.AppHostsInput>();
	});

	it('gives a deploy input the neutral part and exactly one target part (FR-1)', () => {
		expectTypeOf<AppDeployInput['core']>().toEqualTypeOf<Contracts.AppDeployCore>();
		expectTypeOf<AppDeployInput['target']>().toEqualTypeOf<KubernetesTargetPart | EdgeCloudTargetPart>();
		expectTypeOf<AppDeployInput['target']['kind']>().toEqualTypeOf<'kubernetes' | 'edge-cloud'>();
		// The exported name of the kinds is exactly the kinds a target part has (FR-1).
		expectTypeOf<AppDeployInput['target']['kind']>().toEqualTypeOf<AppDeployTargetKind>();
	});

	it('names no object of a Kubernetes target in the neutral part (FR-2)', () => {
		type CoreKeys = keyof Contracts.AppDeployCore;
		expectTypeOf<
			Extract<CoreKeys, 'ref' | 'namespace' | 'ingress' | 'network' | 'policy'>
		>().toEqualTypeOf<never>();
		expectTypeOf<
			Extract<keyof KubernetesTargetPart, 'namespace' | 'ingress' | 'network' | 'policy'>
		>().toEqualTypeOf<'namespace' | 'ingress' | 'network' | 'policy'>();
	});
});
