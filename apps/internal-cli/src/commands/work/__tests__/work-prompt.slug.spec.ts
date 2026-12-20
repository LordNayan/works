import { describe, it, expect, vi } from 'vitest';

vi.mock('@ever-works/agent/database', () => ({
    UserRepository: class {},
    WorkMemberRepository: class {},
}));
vi.mock('@ever-works/agent/entities', () => ({ WorkMemberRole: {} }));
vi.mock('inquirer', () => ({ default: { prompt: vi.fn() } }));

import { WorkPromptService } from '../work-prompt.service';

/**
 * The create command never asks for the slug: it makes one from the name, which
 * may have 100 characters, while a new Work's slug may have 92.
 */
describe('WorkPromptService.promptWorkCreation: the slug made from the name', () => {
    async function slugFor(name: string): Promise<string> {
        const service = new WorkPromptService(undefined as never, undefined as never);
        const stub = service as unknown as {
            promptRequiredText: (message: string) => Promise<string>;
            promptConfirm: () => Promise<boolean>;
        };
        stub.promptRequiredText = vi.fn(async (message: string) =>
            message.startsWith('Work name') ? name : 'A description',
        );
        stub.promptConfirm = vi.fn(async () => false);
        vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const input = await service.promptWorkCreation();
        return input.slug;
    }

    it('keeps a short one whole', async () => {
        await expect(slugFor('AI Tools')).resolves.toBe('ai-tools');
    });

    it('shortens a long one to what the API accepts', async () => {
        await expect(slugFor('x'.repeat(100))).resolves.toBe('x'.repeat(92));
    });
});
