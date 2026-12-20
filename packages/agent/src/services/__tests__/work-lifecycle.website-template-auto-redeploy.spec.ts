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

import { ForbiddenException } from '@nestjs/common';
import { WorkLifecycleService } from '../work-lifecycle.service';
import type { UpdateWorkDto } from '@src/dto/update-work.dto';
import type { User } from '@src/entities/user.entity';

/**
 * `websiteTemplateAutoRedeploy`, the Work's own "Redeploy after template updates" setting: saved only when sent, by
 * whoever may change the Work's other template and deploy settings.
 */
describe('WorkLifecycleService — redeploy after template updates', () => {
    const user = { id: 'u-1', email: 'u@example.com' } as User;
    const work = {
        id: 'w-1',
        name: 'My Work',
        description: 'A description',
        owner: 'acme',
        organization: false,
        readmeConfig: {},
        userId: user.id,
        websiteTemplateAutoUpdate: true,
        websiteTemplateAutoRedeploy: false,
        getRepoOwner: () => 'acme',
    };

    const build = () => {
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

        const { work: saved } = await save({ websiteTemplateAutoRedeploy: value });

        expect(workRepo.update.mock.calls[0][1]).toMatchObject({
            websiteTemplateAutoRedeploy: value,
        });
        expect(saved).toMatchObject({ websiteTemplateAutoRedeploy: value });
    });

    it('leaves it as it is when a client does not send it', async () => {
        const { workRepo, save } = build();

        await save({ websiteTemplateAutoUpdate: false });

        expect(workRepo.update.mock.calls[0][1]).not.toHaveProperty('websiteTemplateAutoRedeploy');
    });

    it('is refused for a member who may not edit the Work', async () => {
        const { workRepo, ownership, save } = build();
        ownership.ensureCanEdit.mockRejectedValue(new ForbiddenException());

        await expect(save({ websiteTemplateAutoRedeploy: true })).rejects.toThrow(
            ForbiddenException,
        );

        expect(ownership.ensureCanEdit).toHaveBeenCalledWith('w-1', user.id);
        expect(workRepo.update).not.toHaveBeenCalled();
    });
});
