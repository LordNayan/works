jest.mock('@src/generators/data-generator/data-generator.service', () => ({
    DataGeneratorService: class DataGeneratorService {},
}));
jest.mock('@src/generators/markdown-generator/markdown-generator.service', () => ({
    MarkdownGeneratorService: class MarkdownGeneratorService {},
}));
jest.mock('@src/generators/website-generator/website-generator.service', () => ({
    WebsiteGeneratorService: class WebsiteGeneratorService {},
}));
jest.mock('@src/generators/website-generator/website-update.service', () => ({
    WebsiteUpdateService: class WebsiteUpdateService {},
}));

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { IDEA_BUILDABLE_WORK_KINDS } from '@ever-works/contracts';
import { WorkMemberRole } from '../../entities/types';
import type { WorkProposal } from '../../entities/work-proposal.entity';
import {
    setPluginEnableGate,
    setPluginListingGate,
} from '../../plugins/services/plugin-listing-gates';
import { IDEA_BUILD_TARGETS_MAX, IdeaBuildChoicesService } from '../idea-build-choices.service';

type FakePlugin = {
    name?: string;
    state?: string;
    visibility?: 'public' | 'hidden' | 'user-only';
    systemPlugin?: boolean;
    autoEnable?: boolean;
    capabilities?: string[];
    settingsSchema?: Record<string, unknown>;
    getDeviceAuthStatus?: jest.Mock;
};

const USER = 'u1';

function makeIdea(overrides: Partial<WorkProposal> = {}): WorkProposal {
    return {
        id: 'idea-1',
        userId: USER,
        organizationId: null,
        recommendedPlugins: [],
        suggestedKind: null,
        buildKind: null,
        buildPluginIds: null,
        targetWorkId: null,
        ...overrides,
    } as WorkProposal;
}

function makeService(
    input: {
        plugins?: Record<string, FakePlugin>;
        /** Plugins whose required settings have a value for this person. */
        configured?: string[];
        userPlugins?: Record<string, { enabled: boolean; autoEnableForWorks?: boolean }>;
        oauthConnected?: string[];
        gitConnected?: string[];
        settings?: Record<string, Record<string, { value: unknown }>>;
        works?: Array<Record<string, unknown>>;
        roles?: Record<string, WorkMemberRole>;
    } = {},
) {
    const plugins = input.plugins ?? {};
    const registered = new Map(
        Object.entries(plugins).map(([id, plugin]) => [
            id,
            {
                state: plugin.state ?? 'loaded',
                manifest: {
                    id,
                    name: plugin.name ?? id,
                    category: 'search',
                    visibility: plugin.visibility,
                    systemPlugin: plugin.systemPlugin,
                    autoEnable: plugin.autoEnable,
                },
                plugin: {
                    id,
                    capabilities: plugin.capabilities ?? ['search'],
                    settingsSchema: plugin.settingsSchema,
                    getDeviceAuthStatus: plugin.getDeviceAuthStatus,
                    startDeviceAuth: plugin.getDeviceAuthStatus ? jest.fn() : undefined,
                    disconnectDeviceAuth: plugin.getDeviceAuthStatus ? jest.fn() : undefined,
                },
            },
        ]),
    );
    const configured = new Set(input.configured ?? Object.keys(plugins));
    const works = input.works ?? [];

    const workRepository = { findAllAccessible: jest.fn(async () => works) };
    const workMembers = {
        getAccessibleWorkIds: jest.fn(async () => Object.keys(input.roles ?? {})),
        getMemberRolesForWorks: jest.fn(async () => new Map(Object.entries(input.roles ?? {}))),
    };
    const ownership = {
        ensureCanEdit: jest.fn(async (workId: string) => {
            const work = works.find((candidate) => candidate.id === workId);
            if (!work) throw new NotFoundException(`Work with id '${workId}' not found`);
            return { work };
        }),
    };
    const registry = { get: jest.fn((id: string) => registered.get(id)) };
    const userPlugins = {
        findByUserAndPlugin: jest.fn(
            async (_userId: string, pluginId: string) => input.userPlugins?.[pluginId] ?? null,
        ),
    };
    const pluginSettings = {
        getResolvedSettings: jest.fn(async (pluginId: string) => input.settings?.[pluginId] ?? {}),
    };
    const pluginOperations = {
        enablePluginForUser: jest.fn(async () => ({})),
        enablePluginForWork: jest.fn(async () => ({})),
    };
    const formSchema = {
        isConfiguredFor: jest.fn(async (entry: { plugin: { id: string } }) =>
            configured.has(entry.plugin.id),
        ),
    };
    const oauth = {
        hasValidCredentials: jest.fn(
            async (_userId: string, id: string) => input.oauthConnected?.includes(id) ?? false,
        ),
    };
    const git = {
        hasValidCredentials: jest.fn(
            async (options: { providerId: string }) =>
                input.gitConnected?.includes(options.providerId) ?? false,
        ),
    };

    const service = new IdeaBuildChoicesService(
        workRepository as never,
        workMembers as never,
        ownership as never,
        registry as never,
        userPlugins as never,
        pluginSettings as never,
        pluginOperations as never,
        formSchema as never,
        oauth as never,
        git as never,
    );
    return { service, workRepository, ownership, pluginOperations, formSchema };
}

const recommends = (...pluginIds: string[]) =>
    makeIdea({
        recommendedPlugins: pluginIds.map((pluginId) => ({
            pluginId,
            reason: `${pluginId} helps`,
        })),
    });

describe('IdeaBuildChoicesService', () => {
    afterEach(() => {
        setPluginListingGate('gated', null);
        setPluginEnableGate('gated', null);
    });

    describe('the plugins the dialog offers', () => {
        const options = async (
            input: Parameters<typeof makeService>[0],
            ...pluginIds: string[]
        ) => {
            const { service } = makeService(input);
            return (await service.options(USER, recommends(...pluginIds))).plugins;
        };

        it('offers a recommended plugin that is ready, with its name and the reason', async () => {
            const plugins = { 'web-search': { name: 'Web Search' } };
            expect(await options({ plugins }, 'web-search')).toEqual([
                {
                    pluginId: 'web-search',
                    name: 'Web Search',
                    category: 'search',
                    reason: 'web-search helps',
                    alwaysOn: false,
                    setup: null,
                },
            ]);
        });

        it('says a plugin still needs a key', async () => {
            const plugins = { 'web-search': { settingsSchema: { required: ['apiKey'] } } };
            const [plugin] = await options({ plugins, configured: [] }, 'web-search');
            expect(plugin.setup).toBe('key');
        });

        it('needs no setup once the key is there', async () => {
            const plugins = { 'web-search': { settingsSchema: { required: ['apiKey'] } } };
            const [plugin] = await options({ plugins, configured: ['web-search'] }, 'web-search');
            expect(plugin.setup).toBeNull();
        });

        it('says a plugin that signs in still needs an account, until one is connected', async () => {
            const plugins = {
                calendar: { capabilities: ['oauth'] },
                'code-host': { capabilities: ['git-provider', 'oauth'] },
            };
            const before = await options({ plugins }, 'calendar', 'code-host');
            expect(before.map((plugin) => plugin.setup)).toEqual(['account', 'account']);

            const after = await options(
                { plugins, oauthConnected: ['calendar'], gitConnected: ['code-host'] },
                'calendar',
                'code-host',
            );
            expect(after.map((plugin) => plugin.setup)).toEqual([null, null]);
        });

        it('accepts a device sign-in, or a key typed by hand, for a plugin that takes either', async () => {
            const settingsSchema = { properties: { token: { type: 'string', 'x-secret': true } } };
            const signedIn = (connected: boolean) => ({
                coder: {
                    capabilities: ['pipeline', 'device-auth'],
                    settingsSchema,
                    getDeviceAuthStatus: jest.fn(async () => ({ connected })),
                },
            });
            const setupOf = async (input: Parameters<typeof makeService>[0]) =>
                (await options(input, 'coder'))[0].setup;

            expect(await setupOf({ plugins: signedIn(false) })).toBe('account');
            expect(await setupOf({ plugins: signedIn(true) })).toBeNull();
            expect(
                await setupOf({
                    plugins: signedIn(false),
                    settings: { coder: { token: { value: 'typed-by-hand' } } },
                }),
            ).toBeNull();
        });

        it.each<[string, Parameters<typeof makeService>[0]]>([
            ['does not exist', {}],
            ['failed to load', { plugins: { tool: { state: 'error' } } }],
            ['is hidden', { plugins: { tool: { visibility: 'hidden' } } }],
            ['is for accounts only', { plugins: { tool: { visibility: 'user-only' } } }],
            [
                'was turned off by the person',
                { plugins: { tool: {} }, userPlugins: { tool: { enabled: false } } },
            ],
        ])('leaves out a recommended plugin that %s', async (_case, input) => {
            expect(await options(input, 'tool')).toEqual([]);
        });

        it('leaves out a plugin the installation withholds, or lets only others turn on', async () => {
            setPluginListingGate('gated', () => false);
            expect(await options({ plugins: { gated: {} } }, 'gated')).toEqual([]);

            setPluginListingGate('gated', null);
            setPluginEnableGate('gated', () => false);
            expect(await options({ plugins: { gated: {} } }, 'gated')).toEqual([]);
        });

        it('marks a plugin that is on for every Work already', async () => {
            const plugins = { system: { systemPlugin: true }, automatic: {} };
            const userPlugins = { automatic: { enabled: true, autoEnableForWorks: true } };
            const offered = await options({ plugins, userPlugins }, 'system', 'automatic');
            expect(offered.map((plugin) => plugin.alwaysOn)).toEqual([true, true]);
        });

        it('lists a plugin recommended twice once', async () => {
            expect(await options({ plugins: { tool: {} } }, 'tool', 'tool')).toHaveLength(1);
        });
    });

    describe('the Works the dialog offers', () => {
        const work = (id: string, overrides: Record<string, unknown> = {}) => ({
            id,
            name: `Work ${id}`,
            slug: id,
            kind: 'directory',
            userId: USER,
            organizationId: null,
            ...overrides,
        });
        const idsFor = async (
            works: Array<Record<string, unknown>>,
            roles: Record<string, WorkMemberRole> = {},
            idea = makeIdea(),
        ) => {
            const { service } = makeService({ works, roles });
            return (await service.options(USER, idea)).works.map((option) => option.id);
        };

        it('lists own Works and the ones shared with the editor role or above', async () => {
            const works = [
                work('own'),
                work('editor', { userId: 'u2' }),
                work('manager', { userId: 'u2' }),
                work('viewer', { userId: 'u2' }),
                work('stranger', { userId: 'u2' }),
            ];
            const roles = {
                editor: WorkMemberRole.EDITOR,
                manager: WorkMemberRole.MANAGER,
                viewer: WorkMemberRole.VIEWER,
            };
            expect(await idsFor(works, roles)).toEqual(['own', 'editor', 'manager']);
        });

        it('leaves out the types the generator refuses', async () => {
            const works = ['repo', 'app', 'project', 'company', 'blog'].map((kind) =>
                work(kind, { kind }),
            );
            expect(await idsFor(works)).toEqual(['company', 'blog']);
        });

        it("leaves out another Organization's Works, for an Idea of an Organization", async () => {
            const works = [
                work('same', { organizationId: 'org-a' }),
                work('other', { organizationId: 'org-b' }),
                work('personal'),
            ];
            const idea = makeIdea({ organizationId: 'org-a' });
            expect(await idsFor(works, {}, idea)).toEqual(['same', 'personal']);
        });

        it('passes the Organization pin to the query and says when the list is cut', async () => {
            const works = Array.from({ length: IDEA_BUILD_TARGETS_MAX + 1 }, (_unused, index) =>
                work(`w${index}`),
            );
            const { service, workRepository } = makeService({ works });
            const options = await service.options(USER, makeIdea(), { organizationId: 'org-a' });
            expect(workRepository.findAllAccessible).toHaveBeenCalledWith(
                expect.objectContaining({ userId: USER, organizationId: 'org-a' }),
            );
            expect(options.works).toHaveLength(IDEA_BUILD_TARGETS_MAX);
            expect(options.hasMoreWorks).toBe(true);
        });
    });

    it('answers the suggested type and what the last build was asked for', async () => {
        const { service } = makeService();
        const idea = makeIdea({
            suggestedKind: 'blog',
            buildKind: 'store',
            buildPluginIds: ['tool'],
            targetWorkId: 'w1',
        });
        expect(await service.options(USER, idea)).toMatchObject({
            kinds: IDEA_BUILDABLE_WORK_KINDS,
            suggestedKind: 'blog',
            buildKind: 'store',
            buildPluginIds: ['tool'],
            targetWorkId: 'w1',
        });
    });

    describe('checking what a caller asks for', () => {
        it('records only the fields that were sent', async () => {
            const { service } = makeService({ plugins: { tool: {} } });
            expect(await service.resolve(USER, makeIdea(), {})).toEqual({});
            expect(await service.resolve(USER, makeIdea(), { kind: 'blog' })).toEqual({
                buildKind: 'blog',
            });
            expect(
                await service.resolve(USER, makeIdea(), { pluginIds: ['tool', 'tool'] }),
            ).toEqual({ buildPluginIds: ['tool'] });
        });

        it('clears what was recorded', async () => {
            const { service } = makeService();
            expect(
                await service.resolve(USER, makeIdea(), {
                    kind: null,
                    pluginIds: [],
                    targetWorkId: null,
                }),
            ).toEqual({ buildKind: null, buildPluginIds: [], targetWorkId: null });
        });

        it.each(['repo', 'app', 'company', 'podcast'])('refuses the type "%s"', async (kind) => {
            const { service } = makeService();
            await expect(service.resolve(USER, makeIdea(), { kind })).rejects.toBeInstanceOf(
                BadRequestException,
            );
        });

        it('refuses a plugin that does not exist, one that needs setup and one that is not theirs to turn on', async () => {
            const { service } = makeService({
                plugins: {
                    search: { name: 'Search', settingsSchema: { required: ['apiKey'] } },
                    gated: {},
                },
                configured: [],
            });
            const ask = (pluginId: string) =>
                service.resolve(USER, makeIdea(), { pluginIds: [pluginId] });

            await expect(ask('missing')).rejects.toThrow('does not exist or is turned off');
            await expect(ask('search')).rejects.toThrow('"Search" is not set up yet');
            setPluginEnableGate('gated', () => false);
            await expect(ask('gated')).rejects.toBeInstanceOf(ForbiddenException);
        });

        it('takes a Work the person can edit', async () => {
            const works = [{ id: 'w1', name: 'Garden', kind: 'directory', organizationId: null }];
            const { service, ownership } = makeService({ works });
            expect(await service.resolve(USER, makeIdea(), { targetWorkId: 'w1' })).toEqual({
                targetWorkId: 'w1',
            });
            expect(ownership.ensureCanEdit).toHaveBeenCalledWith('w1', USER);
        });

        it('passes on the refusal for a Work the person cannot edit', async () => {
            const { service, ownership } = makeService();
            ownership.ensureCanEdit.mockRejectedValueOnce(new ForbiddenException());
            await expect(
                service.resolve(USER, makeIdea(), { targetWorkId: 'w1' }),
            ).rejects.toBeInstanceOf(ForbiddenException);
        });

        it('refuses a Work of another Organization as missing, and one nothing is generated for', async () => {
            const works = [
                { id: 'other-org', name: 'Other', kind: 'blog', organizationId: 'org-b' },
                { id: 'code', name: 'Code', kind: 'repo', organizationId: 'org-a' },
            ];
            const { service } = makeService({ works });
            const idea = makeIdea({ organizationId: 'org-a' });
            await expect(
                service.resolve(USER, idea, { targetWorkId: 'other-org' }),
            ).rejects.toBeInstanceOf(NotFoundException);
            await expect(
                service.resolve(USER, idea, { targetWorkId: 'code' }),
            ).rejects.toBeInstanceOf(BadRequestException);
        });
    });

    it('picks the suggested type and only the plugins that need no setup for a build without a person', async () => {
        const { service } = makeService({
            plugins: {
                ready: {},
                'needs-key': { settingsSchema: { required: ['apiKey'] } },
            },
            configured: ['ready'],
        });
        const idea = { ...recommends('ready', 'needs-key', 'missing'), suggestedKind: 'blog' };
        expect(await service.automatic(USER, idea as WorkProposal)).toEqual({
            buildKind: 'blog',
            buildPluginIds: ['ready'],
        });
    });

    describe('turning the chosen plugins on', () => {
        it('turns one on for the person first when they never did, then for the Work', async () => {
            const { service, pluginOperations } = makeService({ plugins: { tool: {} } });
            expect(await service.turnOnPlugins(USER, 'w1', ['tool'])).toEqual(['tool']);
            expect(pluginOperations.enablePluginForUser).toHaveBeenCalledWith('tool', USER);
            expect(pluginOperations.enablePluginForWork).toHaveBeenCalledWith('w1', 'tool', USER);
        });

        it('leaves the account setting alone when the plugin is on there already', async () => {
            const { service, pluginOperations } = makeService({
                plugins: { tool: {} },
                userPlugins: { tool: { enabled: true } },
            });
            await service.turnOnPlugins(USER, 'w1', ['tool']);
            expect(pluginOperations.enablePluginForUser).not.toHaveBeenCalled();
            expect(pluginOperations.enablePluginForWork).toHaveBeenCalledTimes(1);
        });

        it('writes nothing for a plugin that is on everywhere', async () => {
            const { service, pluginOperations } = makeService({
                plugins: { system: { systemPlugin: true } },
            });
            expect(await service.turnOnPlugins(USER, 'w1', ['system'])).toEqual(['system']);
            expect(pluginOperations.enablePluginForWork).not.toHaveBeenCalled();
        });

        it('goes on without a plugin that is gone, lost its key or cannot be turned on', async () => {
            const { service, pluginOperations } = makeService({
                plugins: {
                    'lost-key': { settingsSchema: { required: ['apiKey'] } },
                    broken: {},
                    tool: {},
                },
                configured: ['broken', 'tool'],
            });
            pluginOperations.enablePluginForWork.mockImplementation((async (
                _workId: string,
                pluginId: string,
            ) => {
                if (pluginId === 'broken') throw new Error('refused');
                return {};
            }) as never);
            expect(
                await service.turnOnPlugins(USER, 'w1', ['gone', 'lost-key', 'broken', 'tool']),
            ).toEqual(['tool']);
        });
    });
});
