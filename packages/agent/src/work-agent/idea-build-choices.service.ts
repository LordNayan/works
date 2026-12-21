import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import {
    IDEA_BUILDABLE_WORK_KINDS,
    isAppWorkKind,
    isProjectWorkKind,
    isRepositoryWorkKind,
    toIdeaBuildableWorkKind,
    type IdeaBuildableWorkKind,
} from '@ever-works/contracts';
import { isDeviceAuthProvider, PLUGIN_CAPABILITIES } from '@ever-works/plugin';
import { WorkMemberRepository } from '../database/repositories/work-member.repository';
import { WorkRepository } from '../database/repositories/work.repository';
import { WorkMemberRole } from '../entities/types';
import type { WorkProposal } from '../entities/work-proposal.entity';
import { GitFacadeService } from '../facades/git.facade';
import { OAuthFacadeService } from '../facades/oauth.facade';
import { UserPluginRepository } from '../plugins/repositories/user-plugin.repository';
import { mayEnablePlugin, withheldPluginIds } from '../plugins/services/plugin-listing-gates';
import { PluginOperationsService } from '../plugins/services/plugin-operations.service';
import {
    loadRegisteredPlugins,
    PluginRegistryService,
    resolvePluginEnabled,
    type RegisteredPlugin,
} from '../plugins/services/plugin-registry.service';
import { PluginSettingsService } from '../plugins/services/plugin-settings.service';
import { GeneratorFormSchemaService } from '../services/generator-form-schema.service';
import { WorkOwnershipService } from '../services/work-ownership.service';
import type { IdeaBuildChoiceColumns } from '../user-research/work-proposal.repository';

/** Most Works the Build dialog offers to improve, newest change first. */
export const IDEA_BUILD_TARGETS_MAX = 200;

/**
 * What a caller asks a build for. A field left out keeps what the Idea already
 * recorded; `null` (or an empty list) clears it.
 */
export interface IdeaBuildChoicesInput {
    kind?: string | null;
    pluginIds?: string[] | null;
    targetWorkId?: string | null;
}

/** What a plugin still needs before it can do anything for this person. */
export type IdeaBuildPluginSetup = 'key' | 'account';

export interface IdeaBuildPluginOption {
    pluginId: string;
    name: string;
    /** The settings page that holds the plugin. */
    category: string;
    reason: string;
    /** On for every new Work already, whatever the build asks for. */
    alwaysOn: boolean;
    setup: IdeaBuildPluginSetup | null;
}

export interface IdeaBuildTargetOption {
    id: string;
    name: string;
    slug: string;
    kind: string;
}

export interface IdeaBuildOptions {
    kinds: readonly IdeaBuildableWorkKind[];
    suggestedKind: IdeaBuildableWorkKind | null;
    buildKind: IdeaBuildableWorkKind | null;
    buildPluginIds: string[] | null;
    targetWorkId: string | null;
    plugins: IdeaBuildPluginOption[];
    works: IdeaBuildTargetOption[];
    /** The person has more Works than {@link IDEA_BUILD_TARGETS_MAX}; the older ones are left out. */
    hasMoreWorks: boolean;
}

type PluginState = Pick<IdeaBuildPluginOption, 'name' | 'category' | 'alwaysOn' | 'setup'>;

/**
 * The three choices of an Idea build: the type of the new Work, the plugins to
 * turn on for it, and an existing Work to improve instead. One place for what
 * may be chosen (the Build dialog), what is accepted (the API), what a build
 * with no person behind it picks (Missions), and what the executor applies.
 */
@Injectable()
export class IdeaBuildChoicesService {
    private readonly logger = new Logger(IdeaBuildChoicesService.name);

    constructor(
        private readonly works: WorkRepository,
        private readonly workMembers: WorkMemberRepository,
        private readonly ownership: WorkOwnershipService,
        private readonly registry: PluginRegistryService,
        private readonly userPlugins: UserPluginRepository,
        private readonly pluginSettings: PluginSettingsService,
        private readonly pluginOperations: PluginOperationsService,
        private readonly formSchema: GeneratorFormSchemaService,
        private readonly oauth: OAuthFacadeService,
        private readonly git: GitFacadeService,
    ) {}

    /**
     * Everything the Build dialog offers for `idea`. `organizationId` narrows the
     * Works to one Organization (the pin of a run token; `undefined` = no pin).
     */
    async options(
        userId: string,
        idea: WorkProposal,
        scope: { organizationId?: string | null } = {},
    ): Promise<IdeaBuildOptions> {
        const [plugins, targets] = await Promise.all([
            this.pluginOptions(userId, idea),
            this.editableWorks(userId, idea, scope.organizationId),
        ]);
        return {
            kinds: IDEA_BUILDABLE_WORK_KINDS,
            suggestedKind: toIdeaBuildableWorkKind(idea.suggestedKind),
            buildKind: toIdeaBuildableWorkKind(idea.buildKind),
            buildPluginIds: idea.buildPluginIds ?? null,
            targetWorkId: idea.targetWorkId ?? null,
            plugins,
            ...targets,
        };
    }

    /**
     * Checks what a caller asked for and answers the columns to record. Throws
     * before anything is written: 400 for a type or a plugin that cannot be
     * used, 403 / 404 for a Work the person cannot edit.
     */
    async resolve(
        userId: string,
        idea: WorkProposal,
        input: IdeaBuildChoicesInput = {},
    ): Promise<IdeaBuildChoiceColumns> {
        const choices: IdeaBuildChoiceColumns = {};
        if (input.kind !== undefined) {
            choices.buildKind = this.checkKind(input.kind);
        }
        if (input.targetWorkId !== undefined) {
            choices.targetWorkId = await this.checkTarget(userId, idea, input.targetWorkId);
        }
        if (input.pluginIds !== undefined) {
            choices.buildPluginIds = await this.checkPlugins(userId, input.pluginIds);
        }
        return choices;
    }

    /**
     * What a build with no person behind it uses: the suggested type and, of the
     * recommended plugins, only the ones that need no setup.
     */
    async automatic(userId: string, idea: WorkProposal): Promise<IdeaBuildChoiceColumns> {
        const plugins = await this.pluginOptions(userId, idea);
        return {
            buildKind: toIdeaBuildableWorkKind(idea.suggestedKind),
            buildPluginIds: plugins
                .filter((plugin) => plugin.setup === null)
                .map((plugin) => plugin.pluginId),
        };
    }

    /**
     * Turns the recorded plugins on for a Work, and for that Work only. A plugin
     * that cannot be turned on any more (removed, turned off, its key deleted)
     * is skipped: the build the person asked for goes on without it.
     */
    async turnOnPlugins(
        userId: string,
        workId: string,
        pluginIds: readonly string[],
    ): Promise<string[]> {
        const turnedOn: string[] = [];
        for (const pluginId of pluginIds) {
            try {
                const isOn = await this.turnOnPlugin(userId, workId, pluginId);
                if (isOn) turnedOn.push(pluginId);
            } catch (error) {
                this.logger.warn(
                    `Plugin "${pluginId}" was not turned on for work ${workId}: ${messageOf(error)}`,
                );
            }
        }
        return turnedOn;
    }

    private async turnOnPlugin(userId: string, workId: string, pluginId: string): Promise<boolean> {
        const state = await this.pluginState(pluginId, userId);
        const isUsable = state !== null && state.setup === null;
        if (!isUsable) {
            this.logger.warn(
                `Plugin "${pluginId}" is not available or not set up; work ${workId} is built without it.`,
            );
            return false;
        }
        if (state.alwaysOn) return true;

        const userPlugin = await this.userPlugins.findByUserAndPlugin(userId, pluginId);
        if (!userPlugin) {
            await this.pluginOperations.enablePluginForUser(pluginId, userId);
        }
        await this.pluginOperations.enablePluginForWork(workId, pluginId, userId);
        return true;
    }

    private checkKind(kind: string | null): IdeaBuildableWorkKind | null {
        if (kind === null) return null;
        const buildable = toIdeaBuildableWorkKind(kind);
        if (buildable) return buildable;
        throw new BadRequestException(
            `An Idea cannot be built into a Work of type "${kind}". ` +
                `Allowed: ${IDEA_BUILDABLE_WORK_KINDS.join(', ')}.`,
        );
    }

    private async checkTarget(
        userId: string,
        idea: WorkProposal,
        workId: string | null,
    ): Promise<string | null> {
        if (workId === null) return null;
        const { work } = await this.ownership.ensureCanEdit(workId, userId);
        if (!isInOrganizationOf(idea, work)) {
            throw new NotFoundException(`Work with id '${workId}' not found`);
        }
        if (!canBeImproved(work.kind)) {
            throw new BadRequestException(
                `Ever Works does not generate the content of "${work.name}" (type "${work.kind}"), ` +
                    `so an Idea cannot improve it.`,
            );
        }
        return work.id;
    }

    private async checkPlugins(userId: string, pluginIds: string[] | null): Promise<string[]> {
        const asked = [...new Set(pluginIds ?? [])];
        for (const pluginId of asked) {
            if (!(await mayEnablePlugin(pluginId, userId))) {
                throw new ForbiddenException(`You may not turn on the plugin "${pluginId}".`);
            }
            const state = await this.pluginState(pluginId, userId);
            if (!state) {
                throw new BadRequestException(
                    `The plugin "${pluginId}" does not exist or is turned off.`,
                );
            }
            if (state.setup !== null) {
                throw new BadRequestException(
                    `"${state.name}" is not set up yet. Set it up in Settings → Plugins, ` +
                        `or build without it.`,
                );
            }
        }
        return asked;
    }

    private async pluginOptions(
        userId: string,
        idea: WorkProposal,
    ): Promise<IdeaBuildPluginOption[]> {
        const reasons = new Map<string, string>();
        for (const plugin of idea.recommendedPlugins ?? []) {
            if (!reasons.has(plugin.pluginId)) reasons.set(plugin.pluginId, plugin.reason);
        }
        const options = await Promise.all(
            [...reasons].map(async ([pluginId, reason]) => {
                const state = await this.pluginState(pluginId, userId);
                return state ? { pluginId, reason, ...state } : null;
            }),
        );
        return options.filter((option): option is IdeaBuildPluginOption => option !== null);
    }

    /** `null` for a plugin this person cannot turn on for a Work. */
    private async pluginState(pluginId: string, userId: string): Promise<PluginState | null> {
        const registered = this.registry.get(pluginId);
        if (!registered) return null;
        const withheld = await withheldPluginIds();
        if (withheld.has(pluginId)) return null;
        if (!(await mayEnablePlugin(pluginId, userId))) return null;
        const [loaded] = await loadRegisteredPlugins([registered]);
        if (!loaded) return null;

        const { manifest } = loaded;
        const visibility = manifest.visibility ?? 'public';
        if (visibility === 'hidden') return null;

        const userPlugin = await this.userPlugins.findByUserAndPlugin(userId, pluginId);
        const isSystemPlugin = manifest.systemPlugin === true;
        const isTurnedOff = userPlugin !== null && !userPlugin.enabled && !isSystemPlugin;
        if (isTurnedOff) return null;

        const alwaysOn = resolvePluginEnabled({
            systemPlugin: manifest.systemPlugin,
            autoEnable: manifest.autoEnable,
            userPlugin,
            workPlugin: null,
            hasWorkContext: true,
        });
        // `user-only` plugins belong to an account and cannot be turned on for a Work.
        if (visibility === 'user-only' && !alwaysOn) return null;

        return {
            name: manifest.name ?? pluginId,
            category: manifest.category,
            alwaysOn,
            setup: await this.missingSetup(loaded, userId),
        };
    }

    private async missingSetup(
        registered: RegisteredPlugin,
        userId: string,
    ): Promise<IdeaBuildPluginSetup | null> {
        const { plugin } = registered;
        const capabilities = plugin.capabilities ?? [];
        const schema = plugin.settingsSchema;
        const hasRequiredSettings =
            (schema?.required?.length ?? 0) > 0 || (schema?.['x-requiredGroups']?.length ?? 0) > 0;
        const isConfigured = await this.formSchema.isConfiguredFor(registered, { userId });
        if (hasRequiredSettings && isConfigured) return null;

        const signsIntoGit = capabilities.includes(PLUGIN_CAPABILITIES.GIT_PROVIDER);
        const signsInWithOAuth = capabilities.includes(PLUGIN_CAPABILITIES.OAUTH);
        const signsInOnDevice =
            capabilities.includes(PLUGIN_CAPABILITIES.DEVICE_AUTH) && !hasRequiredSettings;
        let isConnected = isConfigured;
        if (signsIntoGit) {
            isConnected = await this.git.hasValidCredentials({ userId, providerId: plugin.id });
        } else if (signsInWithOAuth) {
            isConnected = await this.oauth.hasValidCredentials(userId, plugin.id);
        } else if (signsInOnDevice) {
            const isSignedIn = await this.isSignedIn(registered, userId);
            isConnected = isSignedIn || (await this.hasOwnSecret(registered, userId));
        }
        if (isConnected) return null;
        const needsAccount = signsIntoGit || signsInWithOAuth || signsInOnDevice;
        return needsAccount ? 'account' : 'key';
    }

    private async isSignedIn(registered: RegisteredPlugin, userId: string): Promise<boolean> {
        const { plugin } = registered;
        if (!isDeviceAuthProvider(plugin)) return false;
        try {
            const status = await plugin.getDeviceAuthStatus(userId);
            return status.connected;
        } catch (error) {
            this.logger.warn(`Sign-in status of "${plugin.id}" is unknown: ${messageOf(error)}`);
            return false;
        }
    }

    /**
     * A secret this person can fill in has a value: a key typed by hand instead of
     * signing in on the device. The installation's own secrets do not count.
     */
    private async hasOwnSecret(registered: RegisteredPlugin, userId: string): Promise<boolean> {
        const properties = registered.plugin.settingsSchema?.properties ?? {};
        const ownSecrets = Object.keys(properties).filter((key) => {
            const property = properties[key];
            return property['x-secret'] === true && property['x-adminOnly'] !== true;
        });
        if (ownSecrets.length === 0) return false;
        const resolved = await this.pluginSettings.getResolvedSettings(registered.plugin.id, {
            userId,
            includeSecrets: true,
        });
        return ownSecrets.some((key) => {
            const value = resolved[key]?.value;
            return typeof value === 'string' && value.trim() !== '';
        });
    }

    private async editableWorks(
        userId: string,
        idea: WorkProposal,
        organizationId: string | null | undefined,
    ): Promise<Pick<IdeaBuildOptions, 'works' | 'hasMoreWorks'>> {
        const memberWorkIds = await this.workMembers.getAccessibleWorkIds(userId);
        const [accessible, roles] = await Promise.all([
            this.works.findAllAccessible({
                userId,
                memberWorkIds,
                organizationId,
                limit: IDEA_BUILD_TARGETS_MAX + 1,
            }),
            this.workMembers.getMemberRolesForWorks(userId, memberWorkIds),
        ]);
        const works = accessible
            .slice(0, IDEA_BUILD_TARGETS_MAX)
            .filter((work) => {
                const isOwner = work.userId === userId;
                const canEdit = isOwner || isEditorRole(roles.get(work.id));
                return canEdit && isInOrganizationOf(idea, work) && canBeImproved(work.kind);
            })
            .map((work) => ({
                id: work.id,
                name: work.name,
                slug: work.slug,
                kind: work.kind ?? 'default',
            }));
        return { works, hasMoreWorks: accessible.length > IDEA_BUILD_TARGETS_MAX };
    }
}

const EDITOR_ROLES: ReadonlySet<WorkMemberRole> = new Set([
    WorkMemberRole.OWNER,
    WorkMemberRole.MANAGER,
    WorkMemberRole.EDITOR,
]);

function isEditorRole(role: WorkMemberRole | undefined): boolean {
    return role !== undefined && EDITOR_ROLES.has(role);
}

/**
 * An Idea of one Organization never builds into a Work of another. A personal
 * Idea, and a Work that belongs to no Organization, match any.
 */
function isInOrganizationOf(
    idea: Pick<WorkProposal, 'organizationId'>,
    work: { organizationId?: string | null },
): boolean {
    if (!idea.organizationId || !work.organizationId) return true;
    return idea.organizationId === work.organizationId;
}

/** The kinds the generator refuses hold code or nothing at all, never generated content. */
function canBeImproved(kind: string | null | undefined): boolean {
    return !isRepositoryWorkKind(kind) && !isAppWorkKind(kind) && !isProjectWorkKind(kind);
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
