import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@ever-works/agent/facades', () => ({ AiFacadeService: class {} }));

import { AiProviderPromptService } from '../ai-provider-prompt.service';
import { AiProviderRegistryService } from '../../ai-providers/ai-provider-registry.service';

interface PromptStubs {
    promptSelect: (message: string, choices: unknown[], defaultValue?: string) => Promise<string>;
    promptConfirm: () => Promise<boolean>;
    promptPasswordRequired: () => Promise<string>;
}

/**
 * Pressing Enter at every prompt: the default choice, no extra step, and an empty
 * API key, which keeps the saved one. A second key prompt types a new key, so a
 * saved key that was not found shows up as the typed one instead of looping.
 */
function pressEnterEverywhere(service: AiProviderPromptService): void {
    const stubs = service as unknown as PromptStubs;
    stubs.promptSelect = vi.fn(async (_message, _choices, defaultValue) => defaultValue ?? '');
    stubs.promptConfirm = vi.fn(async () => false);
    stubs.promptPasswordRequired = vi
        .fn()
        .mockResolvedValueOnce('')
        .mockResolvedValue('typed-new-api-key-123456');
}

describe('AiProviderPromptService: a rerun of setup offers the saved values', () => {
    let service: AiProviderPromptService;

    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        service = new AiProviderPromptService(new AiProviderRegistryService(), {} as never);
        pressEnterEverywhere(service);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps the values saved under the names the CLI loads', async () => {
        const result = await service.promptAiProviderConfiguration({
            AI_DEFAULT_PROVIDER: 'openai',
            PLUGIN_OPENAI_API_KEY: 'sk-saved-openai-key',
            PLUGIN_OPENAI_DEFAULT_MODEL: 'gpt-6-luna',
            PLUGIN_OPENAI_TEMPERATURE: '0.2',
            PLUGIN_OPENAI_MAX_TOKENS: '1024',
        });

        expect(result.providers).toEqual([
            expect.objectContaining({
                name: 'openai',
                apiKey: 'sk-saved-openai-key',
                model: 'gpt-6-luna',
                temperature: 0.2,
                maxTokens: 1024,
            }),
        ]);
    });

    it('takes a newly typed key over the saved one', async () => {
        const stubs = service as unknown as PromptStubs;
        stubs.promptPasswordRequired = vi.fn().mockResolvedValue('sk-typed-over-saved-key');

        const result = await service.promptAiProviderConfiguration({
            AI_DEFAULT_PROVIDER: 'openai',
            PLUGIN_OPENAI_API_KEY: 'sk-saved-openai-key',
        });

        expect(result.providers).toEqual([
            expect.objectContaining({ name: 'openai', apiKey: 'sk-typed-over-saved-key' }),
        ]);
    });

    it('keeps the values an older setup saved under its own names', async () => {
        const result = await service.promptAiProviderConfiguration({
            AI_DEFAULT_PROVIDER: 'openrouter',
            OPENROUTER_API_KEY: 'sk-or-older-setup-key',
            OPENROUTER_MODEL: 'openai/gpt-6-luna',
        });

        expect(result.providers).toEqual([
            expect.objectContaining({
                name: 'openrouter',
                apiKey: 'sk-or-older-setup-key',
                model: 'openai/gpt-6-luna',
            }),
        ]);
    });
});
