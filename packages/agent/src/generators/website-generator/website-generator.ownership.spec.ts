jest.mock('node:fs/promises', () => ({
    rm: jest.fn().mockResolvedValue(undefined),
}));

import { ConflictException } from '@nestjs/common';
import { WebsiteGeneratorService } from './website-generator.service';
import { WebsiteRepositoryCreationMethod } from '../../items-generator/dto/create-items-generator.dto';
import type { GitFacadeService } from '../../facades/git.facade';
import type { BranchSyncService } from './branch-sync.service';
import type { WebsiteTemplateResolverService } from './website-template-resolver.service';
import type { WorkRepository } from '../../database/repositories/work.repository';
import type { Work } from '../../entities/work.entity';
import type { User } from '../../entities/user.entity';

/**
 * Website repository ownership at creation. The provider's create hands back an EXISTING
 * repository of the same name (without an id) and the template is then force-pushed over it,
 * while a website repository name is derived from the slug and managed storage keeps every
 * account's repositories in one org. So the website create records the repository it MADE,
 * and reuses one it FOUND only when it is provably this Work's (or, for a Work from before the
 * record, when no other Work names it). GitHub and the database are mocks; nothing is pushed
 * anywhere.
 */

const ORG = 'ever-works-cloud';
const WORK_ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const TEMPLATE = {
    id: 'classic',
    name: 'Classic',
    description: 'Classic template',
    owner: 'ever-works',
    repo: 'directory-web-template',
    branch: 'main',
    syncBranches: ['main'],
    betaBranch: 'main',
};

interface WorkState {
    websiteRepositoryFullName?: string | null;
    websiteRepositoryId?: string | null;
}

function managedWork(state: WorkState = {}): Work {
    const work = {
        id: WORK_ID,
        name: 'Tools',
        slug: 'tools',
        gitProvider: 'github',
        organization: true,
        user: { id: 'user-1' },
        websiteRepositoryFullName: state.websiteRepositoryFullName ?? null,
        websiteRepositoryId: state.websiteRepositoryId ?? null,
        sourceRepository: {
            url: `https://github.com/${ORG}/alice-tools`,
            owner: ORG,
            repo: 'alice-tools',
            type: 'data_repo',
            importedAt: new Date('2026-12-01T00:00:00.000Z'),
            relatedRepositories: {
                data: { owner: ORG, repo: 'alice-tools' },
                work: { owner: ORG, repo: 'alice-tools' },
            },
        },
        getRepoOwner(): string {
            return ORG;
        },
        getWebsiteRepo(): string {
            return (
                (this as { sourceRepository?: Work['sourceRepository'] }).sourceRepository
                    ?.relatedRepositories?.website?.repo ?? 'tools-website'
            );
        },
        resolveCommitter: () => ({ name: 'Alice', email: 'alice@example.test' }),
    };
    return work as unknown as Work;
}

const user = { id: 'user-1' } as User;

function repository(name: string, id?: string) {
    return {
        owner: ORG,
        name,
        fullName: `${ORG}/${name}`,
        defaultBranch: 'main',
        isPrivate: true,
        url: `https://github.com/${ORG}/${name}`,
        cloneUrl: `https://github.com/${ORG}/${name}.git`,
        ...(id ? { id } : {}),
    };
}

function harness(options: {
    created: Array<ReturnType<typeof repository> | null>;
    identity?: { id: string; fullName: string } | null;
    others?: string[];
}) {
    const queue = [...options.created];
    const gitFacade = {
        cloneOrPull: jest.fn().mockResolvedValue('/tmp/template'),
        createRepository: jest.fn(async () => queue.shift()),
        createRepositoryFromTemplate: jest.fn(async () => queue.shift()),
        getRepositoryIdentity: jest.fn().mockResolvedValue(options.identity ?? null),
        getCloneUrl: jest.fn(
            (_provider: string, owner: string, name: string) =>
                `https://github.com/${owner}/${name}.git`,
        ),
        getLocalDir: jest.fn().mockReturnValue('/tmp/website'),
        replaceRemote: jest.fn().mockResolvedValue(undefined),
        removeLocalDir: jest.fn().mockResolvedValue(undefined),
        push: jest.fn().mockResolvedValue(undefined),
        updateRepository: jest.fn().mockResolvedValue({}),
        listBranches: jest
            .fn()
            .mockResolvedValue([{ name: 'main', commit: 'abc', isDefault: true }]),
    };
    const branchSync = {
        syncFromTemplate: jest.fn().mockResolvedValue({
            totalBranches: 1,
            synced: 1,
            skipped: 0,
            errors: 0,
            results: [],
        }),
    };
    const resolver = {
        resolve: jest.fn().mockResolvedValue(TEMPLATE),
        resolveForWork: jest.fn().mockResolvedValue(TEMPLATE),
    };
    const works = {
        findOtherWorksResolvingToRepository: jest.fn().mockResolvedValue(options.others ?? []),
        findById: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue(null),
    };
    const service = new WebsiteGeneratorService(
        gitFacade as unknown as GitFacadeService,
        branchSync as unknown as BranchSyncService,
        resolver as unknown as WebsiteTemplateResolverService,
        undefined,
        works as unknown as WorkRepository,
    );
    // The clone helper is not under test.
    jest.spyOn(service as never, 'waitForTargetRepository' as never).mockResolvedValue(
        undefined as never,
    );
    return { service, gitFacade, branchSync, works };
}

describe('WebsiteGeneratorService — website repository ownership at creation', () => {
    it('records the repository a create MADE (its id came back) on the Work, in memory too', async () => {
        const { service, works, gitFacade } = harness({
            created: [repository('tools-website', '555')],
        });
        const work = managedWork({ websiteRepositoryFullName: `${ORG}/tools-website` });

        await service.initialize(work, user, WebsiteRepositoryCreationMethod.DUPLICATE);

        expect(works.update).toHaveBeenCalledWith(WORK_ID, {
            websiteRepositoryFullName: `${ORG}/tools-website`,
            websiteRepositoryId: '555',
        });
        expect(work.websiteRepositoryId).toBe('555');
        expect(gitFacade.push).toHaveBeenCalledTimes(1);
        expect(gitFacade.getRepositoryIdentity).not.toHaveBeenCalled();
    });

    it('refuses a found repository another Work names, before anything is pushed', async () => {
        const { service, gitFacade, branchSync, works } = harness({
            created: [repository('tools-website')],
            others: ['w-other-account'],
        });

        await expect(
            service.initialize(managedWork(), user, WebsiteRepositoryCreationMethod.DUPLICATE),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(works.findOtherWorksResolvingToRepository).toHaveBeenCalledWith(
            ORG,
            'tools-website',
            WORK_ID,
        );
        expect(gitFacade.replaceRemote).not.toHaveBeenCalled();
        expect(gitFacade.push).not.toHaveBeenCalled();
        expect(branchSync.syncFromTemplate).not.toHaveBeenCalled();
        expect(works.update).not.toHaveBeenCalled();
    });

    it('a refusal in create-using-template is not swallowed by the duplicate fallback', async () => {
        const { service, gitFacade, branchSync } = harness({
            created: [repository('tools-website'), repository('tools-website')],
            others: ['w-other-account'],
        });

        await expect(
            service.initialize(
                managedWork(),
                user,
                WebsiteRepositoryCreationMethod.CREATE_USING_TEMPLATE,
            ),
        ).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'website_repository_not_owned' }),
        });
        expect(gitFacade.push).not.toHaveBeenCalled();
        expect(branchSync.syncFromTemplate).not.toHaveBeenCalled();
    });

    it('reuses a found repository GitHub answers with the id this Work recorded (a regeneration)', async () => {
        const { service, gitFacade, works } = harness({
            created: [repository('tools-website')],
            identity: { id: '555', fullName: `${ORG}/tools-website` },
            others: ['w-would-not-matter'],
        });
        const work = managedWork({
            websiteRepositoryFullName: `${ORG}/tools-website`,
            websiteRepositoryId: '555',
        });

        await service.initialize(work, user, WebsiteRepositoryCreationMethod.DUPLICATE);

        expect(gitFacade.push).toHaveBeenCalledTimes(1);
        expect(works.update).not.toHaveBeenCalled();
    });

    it('refuses a found repository GitHub answers with ANOTHER id than the one recorded', async () => {
        const { service, gitFacade } = harness({
            created: [repository('tools-website')],
            identity: { id: '999', fullName: `${ORG}/tools-website` },
        });
        const work = managedWork({
            websiteRepositoryFullName: `${ORG}/tools-website`,
            websiteRepositoryId: '555',
        });

        await expect(
            service.initialize(work, user, WebsiteRepositoryCreationMethod.DUPLICATE),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(gitFacade.push).not.toHaveBeenCalled();
    });

    it('takes the Work’s unique name when the reserved name is taken, records it and moves the website role', async () => {
        const { service, gitFacade, works } = harness({
            created: [repository('tools-website'), repository('tools-website-0f1e2d3', '777')],
        });
        const work = managedWork({ websiteRepositoryFullName: `${ORG}/tools-website` });

        await service.initialize(work, user, WebsiteRepositoryCreationMethod.DUPLICATE);

        expect(gitFacade.createRepository).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ name: 'tools-website-0f1e2d3', organization: ORG }),
            expect.anything(),
        );
        expect(works.update).toHaveBeenCalledWith(
            WORK_ID,
            expect.objectContaining({
                websiteRepositoryFullName: `${ORG}/tools-website-0f1e2d3`,
                websiteRepositoryId: '777',
                sourceRepository: expect.objectContaining({
                    relatedRepositories: expect.objectContaining({
                        website: { owner: ORG, repo: 'tools-website-0f1e2d3' },
                        data: { owner: ORG, repo: 'alice-tools' },
                    }),
                }),
            }),
        );
        expect(work.getWebsiteRepo()).toBe('tools-website-0f1e2d3');
        expect(gitFacade.replaceRemote).toHaveBeenCalledWith(
            'github',
            '/tmp/template',
            'origin',
            `https://github.com/${ORG}/tools-website-0f1e2d3.git`,
        );
        // The repository that was already there is never written to.
        expect(gitFacade.push).toHaveBeenCalledTimes(1);
    });

    it('refuses when the reserved name and the unique name are both taken by repositories it did not make', async () => {
        const { service, gitFacade, works } = harness({
            created: [repository('tools-website'), repository('tools-website-0f1e2d3')],
        });

        await expect(
            service.initialize(
                managedWork({ websiteRepositoryFullName: `${ORG}/tools-website` }),
                user,
                WebsiteRepositoryCreationMethod.DUPLICATE,
            ),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(gitFacade.push).not.toHaveBeenCalled();
        expect(works.update).not.toHaveBeenCalled();
    });

    it('keeps the old behaviour for a Work from before the record when no other Work names the found repository', async () => {
        const { service, gitFacade, works } = harness({
            created: [repository('tools-website')],
        });

        await service.initialize(managedWork(), user, WebsiteRepositoryCreationMethod.DUPLICATE);

        expect(gitFacade.push).toHaveBeenCalledTimes(1);
        // Reused, but nothing recorded: the Work delete will keep it.
        expect(works.update).not.toHaveBeenCalled();
    });

    it('a create that answers no repository decides nothing, records nothing and pushes nothing', async () => {
        const { service, gitFacade, works } = harness({ created: [null] });

        await expect(
            service.initialize(
                managedWork({ websiteRepositoryFullName: `${ORG}/tools-website` }),
                user,
                WebsiteRepositoryCreationMethod.DUPLICATE,
            ),
        ).rejects.toThrow(`Website repository ${ORG}/tools-website was not created`);
        expect(gitFacade.createRepository).toHaveBeenCalledTimes(1);
        expect(works.findOtherWorksResolvingToRepository).not.toHaveBeenCalled();
        expect(gitFacade.getRepositoryIdentity).not.toHaveBeenCalled();
        expect(works.update).not.toHaveBeenCalled();
        expect(gitFacade.push).not.toHaveBeenCalled();
    });
});
