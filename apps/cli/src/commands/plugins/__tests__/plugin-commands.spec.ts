import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const http = {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
};

vi.mock('../../../services/http-client', () => ({
    getHttpClient: () => http,
}));

vi.mock('../../auth', () => ({
    requireAuth: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('ora', () => ({
    default: () => {
        const spinner = {
            start: () => spinner,
            stop: () => spinner,
            succeed: () => spinner,
            fail: () => spinner,
        };
        return spinner;
    },
}));

import { buildDynamicSubcommands } from '../dynamic.command';
import { buildAgentPluginsCommand } from '../agent-plugins.command';

function dynamicSubcommand(name: string) {
    const command = buildDynamicSubcommands().find((candidate) => candidate.name() === name);
    if (!command) {
        throw new Error(`no ${name} subcommand`);
    }
    return command;
}

function printed(log: ReturnType<typeof vi.spyOn>): string {
    return log.mock.calls.map((call) => call.join(' ')).join('\n');
}

describe('plugins subcommands reach the API', () => {
    let log: ReturnType<typeof vi.spyOn>;
    let exit: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        http.get.mockReset();
        http.post.mockReset();
        http.delete.mockReset();
        log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
            throw new Error(`process.exit(${code})`);
        }) as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('catalog lists the entries the API returns', async () => {
        http.get.mockResolvedValue({
            data: { entries: [{ pluginId: 'notion-extractor', description: 'Reads Notion' }] },
        });

        await dynamicSubcommand('catalog').parseAsync([], { from: 'user' });

        expect(http.get).toHaveBeenCalledWith('/plugins/catalog');
        expect(printed(log)).toContain('notion-extractor');
        expect(exit).not.toHaveBeenCalled();
    });

    it('install posts the chosen version and source', async () => {
        http.post.mockResolvedValue({ data: { install: { installState: 'installed' } } });

        await dynamicSubcommand('install').parseAsync(['notion-extractor', '--version', '1.2.3'], {
            from: 'user',
        });

        expect(http.post).toHaveBeenCalledWith('/plugins/notion-extractor/install', {
            version: '1.2.3',
            source: 'npm',
        });
        expect(exit).not.toHaveBeenCalled();
    });

    it('uninstall deletes the install', async () => {
        http.delete.mockResolvedValue({ data: { installState: 'available' } });

        await dynamicSubcommand('uninstall').parseAsync(['notion-extractor'], { from: 'user' });

        expect(http.delete).toHaveBeenCalledWith('/plugins/notion-extractor/install');
        expect(exit).not.toHaveBeenCalled();
    });

    it('install-status prints the install row', async () => {
        http.get.mockResolvedValue({
            data: { installState: 'error', installError: 'no such version' },
        });

        await dynamicSubcommand('install-status').parseAsync(['notion-extractor'], {
            from: 'user',
        });

        expect(http.get).toHaveBeenCalledWith('/plugins/notion-extractor/install-status');
        expect(printed(log)).toContain('no such version');
        expect(exit).not.toHaveBeenCalled();
    });

    it('agent-plugins list sends the search filter', async () => {
        http.get.mockResolvedValue({ data: { enabled: true, packages: [], rejected: [] } });

        await buildAgentPluginsCommand().parseAsync(['list', '--search', 'review'], {
            from: 'user',
        });

        expect(http.get).toHaveBeenCalledWith('/agent-plugins?search=review');
        expect(printed(log)).toContain('No packages found.');
        expect(exit).not.toHaveBeenCalled();
    });

    it('agent-plugins findings and catalog read their endpoints', async () => {
        http.get.mockResolvedValue({ data: { enabled: false } });

        await buildAgentPluginsCommand().parseAsync(['findings'], { from: 'user' });
        await buildAgentPluginsCommand().parseAsync(['catalog'], { from: 'user' });

        expect(http.get).toHaveBeenCalledWith('/agent-plugins/findings');
        expect(http.get).toHaveBeenCalledWith('/agent-plugins/catalog');
        expect(printed(log)).toContain('Agent Plugins support is disabled on this deployment.');
        expect(exit).not.toHaveBeenCalled();
    });
});
