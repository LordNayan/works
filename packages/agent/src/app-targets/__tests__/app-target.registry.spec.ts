/**
 * APW-15 T4 — the registry of App targets on materialised plugins (plan §4.1, §4.3; ACC-15-03).
 *
 * The plugin registry is the real `PluginRegistryService`, and every plugin is registered lazily,
 * as at boot: a cold proxy answers a function for every member, so only an answer from the real
 * instance counts. A test plugin with a made-up target is served without a change anywhere else.
 */

import { EventEmitter2 } from '@nestjs/event-emitter';
import {
    MANAGED_TIER_APP_TARGET,
    MANAGED_TIER_CAPABILITY,
    OWN_CLUSTER_APP_TARGET,
    type AppTargetDescriptor,
    type IAppTargetDriver,
    type IDeploymentPlugin,
    type PluginManifest,
} from '@ever-works/plugin';

import { deriveAppDeployTarget } from '../../database/repositories/work-app-runtime-state.repository';
import { PluginRegistryService } from '../../plugins/services/plugin-registry.service';
import { AppTargetCatalogue, AppTargetRegistry } from '../app-target.registry';

const MADE_UP: AppTargetDescriptor = {
    choice: 'test-made-up-target',
    kind: 'edge-cloud',
    cloudId: 'test-cloud',
    operatedBy: 'customer',
    access: 'cloud-account',
    takes: ['package'],
};

interface FakePlugin {
    id: string;
    capabilities: readonly string[];
    supportsApps?: boolean;
    deployApp?: () => Promise<never>;
    appDriver?: unknown;
}

function appPlugin(id: string, capabilities: readonly string[]): FakePlugin {
    return {
        id,
        capabilities,
        supportsApps: true,
        deployApp: () => Promise.reject(new Error('not deployed in this test')),
    };
}

function withDriver(id: string, driver: unknown): FakePlugin {
    return { id, capabilities: ['deployment'], appDriver: driver };
}

function manifestFor(plugin: FakePlugin): PluginManifest {
    return {
        id: plugin.id,
        name: plugin.id,
        version: '1.0.0',
        description: `${plugin.id} (test)`,
        category: 'deployment',
        capabilities: [...plugin.capabilities],
        systemPlugin: true,
    };
}

/** A registry with every plugin registered lazily, and the journal of what was materialised. */
function lazyRegistry(plugins: readonly FakePlugin[]): {
    registry: PluginRegistryService;
    journal: string[];
} {
    const registry = new PluginRegistryService(new EventEmitter2());
    const journal: string[] = [];
    for (const plugin of plugins) {
        registry.registerLazy(manifestFor(plugin), async () => {
            journal.push(plugin.id);
            return plugin as unknown as IDeploymentPlugin;
        });
    }
    return { registry, journal };
}

const OWN = appPlugin('k8s', ['deployment', 'app-dependency']);
const TIER = appPlugin('k8s-apps-tier', ['deployment', 'apps-tier', 'app-dependency']);
const SITE_ONLY: FakePlugin = { id: 'site-only', capabilities: ['deployment'] };
const MADE_UP_DRIVER: IAppTargetDriver = { targets: [MADE_UP] };
const TEST_PLUGIN = withDriver('test-target-plugin', MADE_UP_DRIVER);

async function catalogueOf(plugins: readonly FakePlugin[]): Promise<AppTargetCatalogue> {
    return new AppTargetRegistry(lazyRegistry(plugins).registry).catalogue();
}

describe('AppTargetRegistry on materialised plugins (APW-15 T4)', () => {
    it('materialises every deployment plugin and wraps the plugins of today', async () => {
        const { registry, journal } = lazyRegistry([OWN, TIER, SITE_ONLY, TEST_PLUGIN]);
        const catalogue = await new AppTargetRegistry(registry).catalogue();

        expect(journal).toEqual(['k8s', 'k8s-apps-tier', 'site-only', 'test-target-plugin']);
        expect(
            catalogue.entries.map(({ pluginId, descriptor, declared }) => ({
                pluginId,
                choice: descriptor.choice,
                declared,
            })),
        ).toEqual([
            { pluginId: 'k8s', choice: 'your-cluster', declared: false },
            { pluginId: 'k8s-apps-tier', choice: 'ever-works-apps', declared: false },
            { pluginId: 'test-target-plugin', choice: 'test-made-up-target', declared: true },
        ]);
        // The real instance, never the proxy that stood in for it.
        expect(catalogue.entries[0].plugin).toBe(OWN);
        expect(catalogue.entries[0].descriptor).toBe(OWN_CLUSTER_APP_TARGET);
        expect(catalogue.entries[1].descriptor).toBe(MANAGED_TIER_APP_TARGET);
        expect(catalogue.entries[2].driver).toBe(MADE_UP_DRIVER);
    });

    it('selects the target of a deployProvider as deriveAppDeployTarget does for the ids of today', async () => {
        const catalogue = await catalogueOf([OWN, TIER, SITE_ONLY]);
        for (const id of [
            '',
            '  ',
            'k8s',
            'ever-works-apps',
            'k8s-apps-tier',
            'site-only',
            'not-a-plugin',
            null,
        ]) {
            expect([id, catalogue.choiceForProvider(id) ?? 'none']).toEqual([
                id,
                deriveAppDeployTarget(id),
            ]);
        }
    });

    it('serves a made-up fourth target from a test plugin, with no change outside that plugin', async () => {
        const catalogue = await catalogueOf([OWN, TIER, TEST_PLUGIN]);

        expect(catalogue.choices()).toEqual([
            'your-cluster',
            'ever-works-apps',
            'test-made-up-target',
        ]);
        expect(catalogue.descriptor('test-made-up-target')).toBe(MADE_UP);
        expect(catalogue.servedBy('test-made-up-target').map((entry) => entry.pluginId)).toEqual([
            'test-target-plugin',
        ]);
        expect(catalogue.choiceForProvider('test-target-plugin')).toBe('test-made-up-target');
    });

    it('answers the questions of plan §1.1 from the descriptors', async () => {
        const catalogue = await catalogueOf([OWN, TIER, TEST_PLUGIN]);

        expect(catalogue.isPlatformTarget('ever-works-apps')).toBe(true);
        expect(catalogue.isPlatformTarget('your-cluster')).toBe(false);
        expect(catalogue.isPlatformTarget('test-made-up-target')).toBe(false);
        expect(catalogue.needsClusterAccess('your-cluster')).toBe(true);
        expect(catalogue.needsClusterAccess('ever-works-apps')).toBe(true);
        expect(catalogue.needsClusterAccess('test-made-up-target')).toBe(false);
        expect(catalogue.mayUseDependencyProvider('your-cluster', ['your-cluster'])).toBe(true);
        expect(catalogue.mayUseDependencyProvider('ever-works-apps', ['your-cluster'])).toBe(false);
        expect(
            catalogue.mayUseDependencyProvider('test-made-up-target', ['test-made-up-target']),
        ).toBe(true);
        expect(catalogue.mayUseDependencyProvider('none', ['none'])).toBe(false);
        for (const unknown of ['none', 'nowhere']) {
            expect(catalogue.descriptor(unknown)).toBeNull();
            expect(catalogue.isPlatformTarget(unknown)).toBe(false);
            expect(catalogue.needsClusterAccess(unknown)).toBe(false);
        }
    });

    it('describes the targets of today when no plugin serves them', async () => {
        const catalogue = await catalogueOf([]);

        expect(catalogue.choices()).toEqual(['your-cluster', 'ever-works-apps']);
        expect(catalogue.descriptor('your-cluster')).toBe(OWN_CLUSTER_APP_TARGET);
        expect(catalogue.servedBy('your-cluster')).toEqual([]);
        expect(catalogue.choiceForProvider('ever-works-apps')).toBe('ever-works-apps');
        // Unlike deriveAppDeployTarget, a plugin that is not loaded serves nothing (a question for T5).
        expect(catalogue.choiceForProvider('k8s')).toBeNull();
    });

    it('leaves out a plugin that is not loaded, cannot be materialised, or serves no App', async () => {
        const registry = new PluginRegistryService(new EventEmitter2());
        registry.register(OWN as unknown as IDeploymentPlugin, manifestFor(OWN), {
            state: 'unloaded',
        });
        registry.registerLazy(manifestFor(TIER), async () => {
            throw new Error('the import failed');
        });
        const failing = appPlugin('fails-on-load', ['deployment']);
        registry.registerLazy(
            manifestFor(failing),
            async () => failing as unknown as IDeploymentPlugin,
            {
                onFirstMaterialize: async (pluginId) => {
                    registry.updateState(pluginId, 'error', new Error('onLoad failed'));
                },
            },
        );
        // The proxy says `deployApp` is a function; the real instance has none.
        registry.registerLazy(
            manifestFor(SITE_ONLY),
            async () => SITE_ONLY as unknown as IDeploymentPlugin,
        );

        expect((await new AppTargetRegistry(registry).catalogue()).entries).toEqual([]);
    });

    it('keeps one meaning per choice and checks a declared driver', async () => {
        const catalogue = await catalogueOf([
            withDriver('claims-none', { targets: [{ ...MADE_UP, choice: 'none' }] }),
            withDriver('platform-own-cluster', {
                targets: [{ ...OWN_CLUSTER_APP_TARGET, operatedBy: 'platform' }],
            }),
            withDriver('incomplete', { targets: [{ choice: 'half-a-target' }] }),
            TEST_PLUGIN,
            withDriver('other-meaning', { targets: [{ ...MADE_UP, kind: 'node' }] }),
            withDriver('same-meaning', { targets: [{ ...MADE_UP }, { ...MADE_UP }] }),
            withDriver('own-cluster-too', { targets: [OWN_CLUSTER_APP_TARGET] }),
        ]);

        expect(
            catalogue.entries.map(({ pluginId, descriptor }) => [pluginId, descriptor.choice]),
        ).toEqual([
            ['test-target-plugin', 'test-made-up-target'],
            ['same-meaning', 'test-made-up-target'],
            ['own-cluster-too', 'your-cluster'],
        ]);
        expect(catalogue.choices()).toEqual([
            'your-cluster',
            'ever-works-apps',
            'test-made-up-target',
        ]);
        expect(catalogue.descriptor('test-made-up-target')).toBe(MADE_UP);
        expect(catalogue.skipped).toEqual([
            "Plugin 'claims-none' may not serve 'none'.",
            "Plugin 'platform-own-cluster' describes 'your-cluster' otherwise than it is described already.",
            "Plugin 'other-meaning' describes 'test-made-up-target' otherwise than it is described already.",
        ]);
    });

    it('lets no plugin describe a platform target of its own, or serve ours without the tier capability', async () => {
        const ownPlatform: AppTargetDescriptor = {
            ...MADE_UP,
            choice: 'test-platform-target',
            operatedBy: 'platform',
            access: 'platform-tier',
        };
        const catalogue = await catalogueOf([
            withDriver('own-platform', { targets: [ownPlatform] }),
            withDriver('tier-without-capability', { targets: [MANAGED_TIER_APP_TARGET] }),
        ]);

        expect(catalogue.entries).toEqual([]);
        expect(catalogue.skipped).toEqual([
            "Plugin 'own-platform' may not describe a platform target of its own ('test-platform-target').",
            "Plugin 'tier-without-capability' serves the platform target 'ever-works-apps' only with the 'apps-tier' capability.",
        ]);
        expect(catalogue.descriptor('test-platform-target')).toBeNull();
        expect(catalogue.isPlatformTarget('test-platform-target')).toBe(false);
        // A plugin-declared platform choice is never selected, by its name or by its plugin's id.
        for (const id of ['test-platform-target', 'own-platform', 'tier-without-capability']) {
            expect(catalogue.choiceForProvider(id)).toBeNull();
        }
        expect(catalogue.choiceForProvider('ever-works-apps')).toBe('ever-works-apps');
    });

    it('serves the managed tier through an appDriver when the plugin declares the tier capability', async () => {
        const driver: IAppTargetDriver = { targets: [MANAGED_TIER_APP_TARGET] };
        const onInstance: FakePlugin = {
            id: 'tier-on-instance',
            capabilities: ['deployment', MANAGED_TIER_CAPABILITY],
            appDriver: driver,
        };
        const inManifest = withDriver('tier-in-manifest', driver);
        const registry = new PluginRegistryService(new EventEmitter2());
        registry.registerLazy(
            manifestFor({ ...onInstance, capabilities: ['deployment'] }),
            async () => onInstance as unknown as IDeploymentPlugin,
        );
        registry.registerLazy(
            manifestFor({ ...inManifest, capabilities: ['deployment', MANAGED_TIER_CAPABILITY] }),
            async () => inManifest as unknown as IDeploymentPlugin,
        );
        const catalogue = await new AppTargetRegistry(registry).catalogue();

        expect(catalogue.servedBy('ever-works-apps').map((entry) => entry.pluginId)).toEqual([
            'tier-on-instance',
            'tier-in-manifest',
        ]);
        expect(catalogue.skipped).toEqual([]);
        // As today, the choice selects the tier; the id of a plugin that serves it selects nothing.
        expect(catalogue.choiceForProvider('tier-on-instance')).toBeNull();
    });
});
