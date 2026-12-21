// The importer only uses the static `DataRepository.create` for Works, and this file
// carries none; mocking it keeps fs-extra/isomorphic-git out of the unit run.
jest.mock('../generators/data-generator/data-repository', () => ({
    DataRepository: { create: jest.fn() },
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AccountImportService } from './account-import.service';
import { GitHubSyncService } from './github-sync.service';
import type { AccountExportPayload } from './types';
import {
    agentRow,
    makeTailImporter,
    skillRow,
    taskRow,
} from './__tests__/agents-skills-tasks.fixture';

/**
 * GitHub Sync, push then pull, through the real repository writer, reader and importer:
 * the Agents, Skills and Tasks a push writes into the sync repository come back into the
 * account on pull. Git and the entity services are the only stand-ins.
 */
describe('GitHubSyncService pull restores Agents, Skills and Tasks', () => {
    let repoDir: string;

    beforeEach(() => {
        repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-tail-'));
    });

    afterEach(() => {
        fs.rmSync(repoDir, { recursive: true, force: true });
    });

    function exported(): AccountExportPayload {
        return {
            version: 2,
            exportedAt: '2026-12-21T09:00:00.000Z',
            includesSecrets: false,
            data: {
                profile: { username: 'octocat', email: 'octocat@example.com' },
                works: [],
                userPlugins: [],
                agents: [agentRow('ceo')],
                skills: [skillRow('release-notes')],
                tasks: [taskRow('T-4', 'Write the launch post')],
            },
        };
    }

    function makeServices() {
        const queryRunner = {
            connect: jest.fn().mockResolvedValue(undefined),
            startTransaction: jest.fn().mockResolvedValue(undefined),
            commitTransaction: jest.fn().mockResolvedValue(undefined),
            rollbackTransaction: jest.fn().mockResolvedValue(undefined),
            release: jest.fn().mockResolvedValue(undefined),
        };
        const dataSource = { createQueryRunner: jest.fn().mockReturnValue(queryRunner) };
        const userRepository = {
            findById: jest.fn().mockResolvedValue({
                id: 'user-1',
                username: 'octocat',
                email: 'octocat@example.com',
            }),
            update: jest.fn().mockResolvedValue(undefined),
        };
        const workRepository = { findByUser: jest.fn().mockResolvedValue([]) };
        const pluginRepository = { findByPluginId: jest.fn().mockResolvedValue(null) };
        const gitFacade = {
            cloneOrPull: jest.fn().mockResolvedValue(repoDir),
            addAll: jest.fn().mockResolvedValue(undefined),
            getStatus: jest.fn().mockResolvedValue([{ file: 'manifest.json' }]),
            commit: jest.fn().mockResolvedValue(undefined),
            push: jest.fn().mockResolvedValue(undefined),
        };
        const syncConfigRepository = {
            findByUser: jest.fn().mockResolvedValue({
                repoOwner: 'octocat',
                repoName: 'cfg',
                includeSecrets: false,
            }),
            updateLastPush: jest.fn().mockResolvedValue(undefined),
            updateLastPull: jest.fn().mockResolvedValue(undefined),
            updateError: jest.fn().mockResolvedValue(undefined),
        };
        const exportService = { exportAccountData: jest.fn().mockResolvedValue(exported()) };
        const tail = makeTailImporter();

        const importService = new AccountImportService(
            dataSource as never,
            workRepository as never,
            {} as never,
            {} as never,
            { upsert: jest.fn() } as never,
            { upsert: jest.fn() } as never,
            pluginRepository as never,
            userRepository as never,
            {} as never,
            {} as never,
            gitFacade as never,
            { get: jest.fn() } as never,
            tail.importer,
        );
        const sync = new GitHubSyncService(
            gitFacade as never,
            {} as never,
            userRepository as never,
            syncConfigRepository as never,
            exportService as never,
            importService,
        );
        return { sync, tail, syncConfigRepository };
    }

    it('counts the pushed Agents, Skills and Tasks in the pull preview', async () => {
        const { sync, tail } = makeServices();
        await sync.pushToGitHub('user-1');

        const preview = await sync.pullFromGitHub('user-1');

        expect(preview.valid).toBe(true);
        expect(preview.version).toBe(2);
        expect(preview).toMatchObject({ agentCount: 1, skillCount: 1, taskCount: 1 });
        expect(tail.agentExport.importOne).not.toHaveBeenCalled();
    });

    it('creates the pushed Agents, Skills and Tasks on pull', async () => {
        const { sync, tail, syncConfigRepository } = makeServices();
        await sync.pushToGitHub('user-1');

        const result = await sync.applyPull('user-1', []);

        expect(result.success).toBe(true);
        expect(tail.agentExport.importOne).toHaveBeenCalledWith(
            'user-1',
            expect.objectContaining({ identity: expect.objectContaining({ slug: 'ceo' }) }),
            { onConflict: 'skip' },
        );
        expect(tail.skillsService.create).toHaveBeenCalledWith(
            'user-1',
            expect.objectContaining({ slug: 'release-notes' }),
        );
        expect(tail.tasksService.create).toHaveBeenCalledWith(
            'user-1',
            expect.objectContaining({ title: 'Write the launch post' }),
        );
        expect(result).toMatchObject({ agentsImported: 1, skillsImported: 1, tasksImported: 1 });
        expect(syncConfigRepository.updateLastPull).toHaveBeenCalledWith('user-1');
    });

    it('skips the Agents and Skills a second pull finds already there', async () => {
        const { sync, tail } = makeServices();
        await sync.pushToGitHub('user-1');
        await sync.applyPull('user-1', []);

        const again = await sync.applyPull('user-1', []);

        expect(again).toMatchObject({
            agentsImported: 0,
            agentsSkipped: 1,
            skillsImported: 0,
            skillsSkipped: 1,
        });
        expect(tail.overwritten).toEqual([]);
        expect(tail.agentSlugs.has('ceo-2')).toBe(false);
        expect(again.warnings).toEqual([]);
    });
});
