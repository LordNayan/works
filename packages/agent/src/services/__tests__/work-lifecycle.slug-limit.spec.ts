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

import { BadRequestException } from '@nestjs/common';
import { WorkLifecycleService } from '../work-lifecycle.service';
import type { CreateWorkDto } from '@src/dto/create-work.dto';
import type { User } from '@src/entities/user.entity';

/**
 * A new Work's slug names its repositories, so `createWork` refuses one over 92
 * characters. Every caller that passes on a typed slug goes through it: REST
 * create, quick-create, the MCP tool, the CLIs. A Work that links an existing
 * repository (`repo`, `app`) is exempt.
 */
describe('WorkLifecycleService.createWork: the slug limit of a new Work', () => {
    const user = { id: 'u-1', email: 'u@example.com' } as User;
    const AT_LIMIT = 'a'.repeat(92);
    const TOO_LONG = 'a'.repeat(93);

    function makeService() {
        const workRepo = {
            create: jest.fn(async (data: Record<string, unknown>) => ({
                id: 'w-1',
                ...data,
                getRepoOwner: () => 'octocat',
            })),
            updateGenerateStatus: jest.fn(),
            findRepositoryWorksWrapping: jest.fn().mockResolvedValue([]),
        };
        const userRepo = {
            findById: jest.fn().mockResolvedValue({ id: user.id, onboardingState: null }),
        };
        const templateCatalog = {
            getVisibleTemplateForUser: jest.fn().mockResolvedValue(null),
            getWebsiteTemplateIdForNewWork: jest.fn().mockResolvedValue(null),
        };
        const everWorksGit = { isEnabled: jest.fn(() => true), createRepository: jest.fn() };
        const service = new WorkLifecycleService(
            workRepo as never,
            userRepo as never,
            { getItems: jest.fn().mockResolvedValue([]) } as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            { isHiddenProvider: () => false } as never,
            templateCatalog as never,
            {} as never,
            { assertWithinQuota: jest.fn() } as never,
            everWorksGit as never,
            {} as never,
            { emit: jest.fn() } as never,
            { emit: jest.fn(), emitAsync: jest.fn().mockResolvedValue([]) } as never,
            {} as never,
            { hasRepositoryAccess: jest.fn().mockResolvedValue(true) } as never,
        );
        return { service, workRepo, everWorksGit, templateCatalog };
    }

    const dto = (over: Partial<CreateWorkDto>): CreateWorkDto =>
        ({
            slug: 'my-work',
            name: 'My Work',
            description: 'A description',
            organization: false,
            gitProvider: 'github',
            ...over,
        }) as CreateWorkDto;

    it('refuses a 93-character slug with a 400 that says the limit, before any side effect', async () => {
        const { service, workRepo, everWorksGit, templateCatalog } = makeService();

        const refused = service.createWork(
            dto({ slug: TOO_LONG, storageProvider: 'ever-works-git' }),
            user,
        );

        await expect(refused).rejects.toBeInstanceOf(BadRequestException);
        await expect(refused).rejects.toMatchObject({
            response: { status: 'error', message: expect.stringContaining('at most 92') },
        });
        expect(templateCatalog.getWebsiteTemplateIdForNewWork).not.toHaveBeenCalled();
        expect(everWorksGit.createRepository).not.toHaveBeenCalled();
        expect(workRepo.create).not.toHaveBeenCalled();
    });

    it.each(['website', 'landing-page', 'blog', 'directory', 'store', 'unknown-kind'])(
        'refuses it for the kind %s too',
        async (kind) => {
            const { service } = makeService();
            await expect(
                service.createWork(dto({ slug: TOO_LONG, kind }), user),
            ).rejects.toBeInstanceOf(BadRequestException);
        },
    );

    it('creates a Work whose slug is exactly 92 characters', async () => {
        const { service, workRepo } = makeService();
        await service.createWork(dto({ slug: AT_LIMIT }), user);
        expect(workRepo.create).toHaveBeenCalledWith(
            expect.objectContaining({ slug: AT_LIMIT }),
            user,
        );
    });

    it('accepts a longer slug for a Repository Work, whose repository keeps its own name', async () => {
        const { service, workRepo } = makeService();
        await service.createWork(
            dto({
                slug: TOO_LONG,
                kind: 'repo',
                repositoryUrl: 'https://github.com/octocat/hello-world',
            }),
            user,
        );
        expect(workRepo.create).toHaveBeenCalledWith(
            expect.objectContaining({ slug: TOO_LONG, kind: 'repo' }),
            user,
        );
    });

    it('hands an App Work over without looking at the length of its slug', async () => {
        const { service } = makeService();
        const create = jest.fn().mockResolvedValue({ status: 'success' });
        Object.assign(service, { appWorkCreate: { create } });
        await service.createWork(dto({ slug: TOO_LONG, kind: 'app' }), user);
        expect(create).toHaveBeenCalledWith(expect.objectContaining({ slug: TOO_LONG }), user);
    });
});
