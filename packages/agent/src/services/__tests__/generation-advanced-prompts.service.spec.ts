import { GenerationAdvancedPromptsService } from '../generation-advanced-prompts.service';
import type { WorkAdvancedPromptsRepository } from '../../database/repositories/work-advanced-prompts.repository';
import type { WorkAdvancedPrompts } from '../../entities/work-advanced-prompts.entity';

function storedPrompts(fields: Partial<WorkAdvancedPrompts>): WorkAdvancedPrompts {
    return {
        id: 'row-1',
        workId: 'work-coffee',
        relevanceAssessment: null,
        itemGeneration: null,
        itemExtraction: null,
        searchQuery: null,
        categorization: null,
        deduplication: null,
        sourceValidation: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-02T00:00:00Z'),
        ...fields,
    } as WorkAdvancedPrompts;
}

describe('GenerationAdvancedPromptsService', () => {
    let findByWorkId: jest.Mock;
    let service: GenerationAdvancedPromptsService;
    let logSpy: jest.SpyInstance;

    beforeEach(() => {
        findByWorkId = jest.fn();
        service = new GenerationAdvancedPromptsService({
            findByWorkId,
        } as unknown as WorkAdvancedPromptsRepository);
        logSpy = jest
            .spyOn((service as unknown as { logger: { log: () => void } }).logger, 'log')
            .mockImplementation(() => undefined);
    });

    it('reads the prompts of the Work it is given', async () => {
        findByWorkId.mockResolvedValue(null);

        await service.resolveForGeneration('work-coffee');

        expect(findByWorkId).toHaveBeenCalledWith('work-coffee');
    });

    it('maps each of the seven stored prompts to its context field, and nothing else', async () => {
        findByWorkId.mockResolvedValue(
            storedPrompts({
                relevanceAssessment: 'Keep only roasters.',
                itemGeneration: 'Name the origin of each coffee.',
                itemExtraction: 'Read the price.',
                searchQuery: 'Search in French too.',
                categorization: 'Group by roast level.',
                deduplication: 'Same roaster, same item.',
                sourceValidation: 'Prefer the roaster site.',
            }),
        );

        const prompts = await service.resolveForGeneration('work-coffee');

        expect(prompts).toEqual({
            relevanceAssessment: 'Keep only roasters.',
            itemGeneration: 'Name the origin of each coffee.',
            itemExtraction: 'Read the price.',
            searchQuery: 'Search in French too.',
            categorization: 'Group by roast level.',
            deduplication: 'Same roaster, same item.',
            sourceValidation: 'Prefer the roaster site.',
        });
    });

    it('keeps the empty fields of a Work with one saved prompt as they are stored', async () => {
        findByWorkId.mockResolvedValue(storedPrompts({ itemGeneration: 'Name the origin.' }));

        const prompts = await service.resolveForGeneration('work-coffee');

        expect(prompts?.itemGeneration).toBe('Name the origin.');
        expect(prompts?.searchQuery).toBeNull();
    });

    it('answers null when the Work has no saved prompts', async () => {
        findByWorkId.mockResolvedValue(null);

        await expect(service.resolveForGeneration('work-coffee')).resolves.toBeNull();
    });

    it('answers null when every saved prompt is empty', async () => {
        findByWorkId.mockResolvedValue(storedPrompts({ itemGeneration: '', searchQuery: null }));

        await expect(service.resolveForGeneration('work-coffee')).resolves.toBeNull();
    });

    it('writes the field-names-only audit entry, never the prompt text', async () => {
        findByWorkId.mockResolvedValue(storedPrompts({ itemGeneration: 'SECRET-PROMPT-TEXT' }));

        await service.resolveForGeneration('work-coffee');

        expect(logSpy).toHaveBeenCalledTimes(1);
        const entry = logSpy.mock.calls[0][0];
        expect(entry).toEqual({
            message: 'advanced-prompts loaded for generation',
            workId: 'work-coffee',
            activeFields: ['itemGeneration'],
        });
        expect(JSON.stringify(entry)).not.toContain('SECRET-PROMPT-TEXT');
    });

    it('lets a failed read reach the caller', async () => {
        const failure = new Error('database unavailable');
        findByWorkId.mockRejectedValue(failure);

        await expect(service.resolveForGeneration('work-coffee')).rejects.toBe(failure);
    });

    it('has resolveForGeneration as its only method, the one the worker may call', () => {
        const methods = Object.getOwnPropertyNames(
            GenerationAdvancedPromptsService.prototype,
        ).filter((name) => name !== 'constructor');

        expect(methods).toEqual(['resolveForGeneration']);
    });
});
