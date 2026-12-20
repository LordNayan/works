/**
 * App Works — the targets the loaded plugins serve (APW-15 T4, plan §4.1, §4.3; FR-3, FR-4).
 *
 * Every loaded deployment plugin is materialised and asked for its driver: the `appDriver` it
 * declares or, for a plugin of today that passes `isAppDeploymentPlugin` and declares none,
 * `legacyClusterDriver` over the target today's rule gives it. The answer is an
 * {@link AppTargetCatalogue}, a snapshot whose questions are synchronous, so a hot read can hold
 * one.
 *
 * The catalogue answers the four questions of plan §1.1 from the descriptors: is the target ours
 * or the customer's, does it need cluster access, may it have this dependency provider, and which
 * target a Work's `deployProvider` selects. Pages keep their words keyed by the choice.
 *
 * Nothing reads it yet: APW-15 T5 moves the state repository, the facade, the target service and
 * the contracts list onto it.
 */

import { Injectable, Logger } from '@nestjs/common';
import { APP_DEPLOY_TARGET_CHOICES } from '@ever-works/contracts';
import {
    BUILT_IN_APP_TARGETS,
    isAppDeploymentPlugin,
    isAppTargetDriver,
    legacyClusterDriver,
    legacyClusterTarget,
    PLUGIN_CAPABILITIES,
    type AppTargetDescriptor,
    type IAppTargetDriver,
    type IDeploymentPlugin,
} from '@ever-works/plugin';

import { materializeUsablePlugin } from '../plugins/services/plugin-operation.util';
import {
    PluginRegistryService,
    type RegisteredPlugin,
} from '../plugins/services/plugin-registry.service';

/** One target one plugin serves. */
export interface AppTargetEntry {
    readonly pluginId: string;
    /** The materialised plugin, never a lazy stub. */
    readonly plugin: IDeploymentPlugin;
    readonly driver: IAppTargetDriver;
    readonly descriptor: AppTargetDescriptor;
    /** `true` for the plugin's own `appDriver`, `false` for `legacyClusterDriver`. */
    readonly declared: boolean;
}

/** A plugin and its driver, before its targets are checked against each other. */
export interface AppTargetDriverOf {
    readonly pluginId: string;
    readonly plugin: IDeploymentPlugin;
    readonly driver: IAppTargetDriver;
    readonly declared: boolean;
}

/** The targets of one moment: the built-in descriptors and every target a loaded plugin serves. */
export class AppTargetCatalogue {
    readonly entries: readonly AppTargetEntry[];
    private readonly byChoice = new Map<string, AppTargetDescriptor>();

    /**
     * A choice has one meaning. The built-in descriptors come first; a plugin may serve one of
     * them only with the same descriptor, may not claim another value of the contracts list (that
     * is, "no target"), and a later plugin may serve a choice of its own only as the first one
     * described it. A target that breaks this is left out and `onSkip` hears why.
     */
    constructor(
        drivers: readonly AppTargetDriverOf[],
        onSkip: (reason: string) => void = () => {},
    ) {
        for (const builtIn of BUILT_IN_APP_TARGETS) {
            this.byChoice.set(builtIn.choice, builtIn);
        }
        const listed: readonly string[] = APP_DEPLOY_TARGET_CHOICES;
        const entries: AppTargetEntry[] = [];
        for (const { pluginId, plugin, driver, declared } of drivers) {
            for (const descriptor of driver.targets) {
                const known = this.byChoice.get(descriptor.choice);
                if (!known && listed.includes(descriptor.choice)) {
                    onSkip(`Plugin '${pluginId}' may not serve '${descriptor.choice}'.`);
                    continue;
                }
                if (known && !sameDescriptor(known, descriptor)) {
                    onSkip(
                        `Plugin '${pluginId}' describes '${descriptor.choice}' otherwise than it is described already.`,
                    );
                    continue;
                }
                const twice = entries.some(
                    (entry) =>
                        entry.pluginId === pluginId &&
                        entry.descriptor.choice === descriptor.choice,
                );
                if (twice) {
                    continue;
                }
                this.byChoice.set(descriptor.choice, known ?? descriptor);
                entries.push({ pluginId, plugin, driver, descriptor, declared });
            }
        }
        this.entries = entries;
    }

    /** Every choice a target is described for: the built-in ones, then the plugins' own. */
    choices(): readonly string[] {
        return [...this.byChoice.keys()];
    }

    descriptor(choice: string): AppTargetDescriptor | null {
        return this.byChoice.get(choice) ?? null;
    }

    /** The loaded plugins that serve `choice`, in the order the plugin registry holds them. */
    servedBy(choice: string): readonly AppTargetEntry[] {
        return this.entries.filter((entry) => entry.descriptor.choice === choice);
    }

    /** Whether the platform runs the target (ours), not the customer. */
    isPlatformTarget(choice: string): boolean {
        return this.descriptor(choice)?.operatedBy === 'platform';
    }

    /** Whether work on the target dials a cluster. */
    needsClusterAccess(choice: string): boolean {
        return this.descriptor(choice)?.kind === 'kubernetes';
    }

    /** Whether the target may have a dependency provider that serves the choices `served`. */
    mayUseDependencyProvider(choice: string, served: readonly string[]): boolean {
        return this.byChoice.has(choice) && served.includes(choice);
    }

    /**
     * The target a Work's `deployProvider` selects (APW-06 FR-63), or `null` for none.
     *
     * A value that is the choice of a platform target selects it; a plugin id selects the first
     * customer target that plugin serves. The caller normalises aliases and case first.
     */
    choiceForProvider(providerId: string | null | undefined): string | null {
        const id = typeof providerId === 'string' ? providerId.trim() : '';
        if (!id) {
            return null;
        }
        const named = this.byChoice.get(id);
        if (named?.operatedBy === 'platform') {
            return named.choice;
        }
        const served = this.entries.find(
            (entry) => entry.pluginId === id && entry.descriptor.operatedBy === 'customer',
        );
        return served?.descriptor.choice ?? null;
    }
}

/** Reads the targets of the loaded plugins. Not bound in a module yet (APW-15 T5). */
@Injectable()
export class AppTargetRegistry {
    private readonly logger = new Logger(AppTargetRegistry.name);

    constructor(private readonly plugins: PluginRegistryService) {}

    /**
     * The catalogue of this moment. Every plugin is materialised before it is asked: a cold lazy
     * proxy answers a function for every member it does not define. A plugin that is not loaded,
     * cannot be materialised, or is left in `error` by its first load serves nothing.
     */
    async catalogue(): Promise<AppTargetCatalogue> {
        const drivers: AppTargetDriverOf[] = [];
        for (const registered of this.plugins.getByCapability(PLUGIN_CAPABILITIES.DEPLOYMENT)) {
            if (registered.state !== 'loaded') {
                continue;
            }
            const pluginId = registered.plugin.id;
            const plugin = await materializeUsablePlugin<IDeploymentPlugin>(
                registered,
                pluginId,
                (reason) => this.logger.warn(reason),
            );
            const found = plugin ? this.driverOf(registered, plugin) : null;
            if (plugin && found) {
                drivers.push({ pluginId, plugin, ...found });
            }
        }
        return new AppTargetCatalogue(drivers, (reason) => this.logger.warn(reason));
    }

    private driverOf(
        registered: RegisteredPlugin,
        plugin: IDeploymentPlugin,
    ): { driver: IAppTargetDriver; declared: boolean } | null {
        if (plugin.appDriver !== undefined) {
            if (isAppTargetDriver(plugin.appDriver)) {
                return { driver: plugin.appDriver, declared: true };
            }
            this.logger.warn(
                `Plugin '${registered.plugin.id}' declares an App driver that is not complete.`,
            );
            return null;
        }
        if (!isAppDeploymentPlugin(plugin)) {
            return null;
        }
        const capabilities = [
            ...(Array.isArray(plugin.capabilities) ? plugin.capabilities : []),
            ...(Array.isArray(registered.manifest?.capabilities)
                ? registered.manifest.capabilities
                : []),
        ];
        return { driver: legacyClusterDriver(legacyClusterTarget(capabilities)), declared: false };
    }
}

function sameDescriptor(a: AppTargetDescriptor, b: AppTargetDescriptor): boolean {
    return (
        a.choice === b.choice &&
        a.kind === b.kind &&
        a.cloudId === b.cloudId &&
        a.operatedBy === b.operatedBy &&
        a.access === b.access &&
        a.takes.length === b.takes.length &&
        a.takes.every((input) => b.takes.includes(input))
    );
}
