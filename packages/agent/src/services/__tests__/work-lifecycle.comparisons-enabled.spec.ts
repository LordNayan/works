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

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkLifecycleService } from '../work-lifecycle.service';
import type { UpdateWorkDto } from '@src/dto/update-work.dto';
import type { User } from '@src/entities/user.entity';

/**
 * `comparisonsEnabled`, the switch `ComparisonSchedulerService` reads to write the next comparison
 * of a Work on its own: saved only when sent, by whoever may edit the Work, and refused for the
 * kinds whose comparison generation is refused anyway.
 */
describe('WorkLifecycleService — scheduled comparisons switch', () => {
    const user = { id: 'u-1', email: 'u@example.com' } as User;

    const build = (kind = 'directory') => {
        const work = {
            id: 'w-1',
            name: 'My Work',
            description: 'A description',
            owner: 'acme',
            organization: false,
            readmeConfig: {},
            userId: user.id,
            kind,
            comparisonsEnabled: false,
            getRepoOwner: () => 'acme',
        };
        const workRepo = {
            update: jest.fn(async (_id: string, data: Record<string, unknown>) => ({
                ...work,
                ...data,
            })),
        };
        const ownership = { ensureCanEdit: jest.fn().mockResolvedValue({ work }) };
        const service = new WorkLifecycleService(
            workRepo as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            ownership as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            { emit: jest.fn(), emitAsync: jest.fn().mockResolvedValue([]) } as never,
            {} as never,
            {} as never,
        );
        const save = (dto: UpdateWorkDto) => service.updateWork('w-1', dto, user);
        return { workRepo, ownership, save };
    };

    it.each([true, false])('saves %s when it is sent', async (value) => {
        const { workRepo, save } = build();

        const { work: saved } = await save({ comparisonsEnabled: value });

        expect(workRepo.update.mock.calls[0][1]).toMatchObject({ comparisonsEnabled: value });
        expect(saved).toMatchObject({ comparisonsEnabled: value });
    });

    it('leaves it as it is when a client does not send it', async () => {
        const { workRepo, save } = build();

        await save({ communityPrEnabled: true });

        expect(workRepo.update.mock.calls[0][1]).not.toHaveProperty('comparisonsEnabled');
    });

    it.each(['repo', 'app', 'project'])('refuses to turn it on for a %s Work', async (kind) => {
        const { workRepo, save } = build(kind);

        const refusal = save({ comparisonsEnabled: true });

        await expect(refusal).rejects.toThrow(BadRequestException);
        await expect(refusal).rejects.toThrow(/scheduled comparison generation is not available/);
        expect(workRepo.update).not.toHaveBeenCalled();
    });

    it.each(['repo', 'app', 'project'])('still lets a %s Work turn it off', async (kind) => {
        const { workRepo, save } = build(kind);

        await save({ comparisonsEnabled: false });

        expect(workRepo.update.mock.calls[0][1]).toMatchObject({ comparisonsEnabled: false });
    });

    it('is refused for a member who may not edit the Work', async () => {
        const { workRepo, ownership, save } = build();
        ownership.ensureCanEdit.mockRejectedValue(new ForbiddenException());

        await expect(save({ comparisonsEnabled: true })).rejects.toThrow(ForbiddenException);

        expect(ownership.ensureCanEdit).toHaveBeenCalledWith('w-1', user.id);
        expect(workRepo.update).not.toHaveBeenCalled();
    });
});
