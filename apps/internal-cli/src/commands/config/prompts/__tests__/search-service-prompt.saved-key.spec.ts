import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SearchServicePromptService } from '../search-service-prompt.service';

interface PromptStubs {
    promptSelect: (
        message: string,
        choices: Array<{ value: string }>,
        defaultValue?: string,
    ) => Promise<string>;
    promptPassword: () => Promise<string>;
    promptPasswordRequired: () => Promise<string>;
}

describe('SearchServicePromptService: a rerun of setup and the saved Tavily key', () => {
    let service: SearchServicePromptService;
    let fetchSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);

        service = new SearchServicePromptService();
        const stubs = service as unknown as PromptStubs;
        stubs.promptSelect = vi.fn(async (_message, choices, defaultValue) => {
            return defaultValue ?? choices[0].value;
        });
        stubs.promptPassword = vi.fn(async () => 'tvly-typed-new-key-123456');
        stubs.promptPasswordRequired = vi.fn(async () => '');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps the saved key when the prompt is left empty', async () => {
        const result = await service.promptSearchServiceConfiguration({
            PLUGIN_TAVILY_API_KEY: 'tvly-saved-key-123456',
        });

        expect(result.tavilyApiKey).toBe('tvly-saved-key-123456');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('keeps the key an older setup saved as TAVILY_API_KEY', async () => {
        const result = await service.promptSearchServiceConfiguration({
            TAVILY_API_KEY: 'tvly-older-setup-key-123456',
        });

        expect(result.tavilyApiKey).toBe('tvly-older-setup-key-123456');
    });

    it('checks and takes a newly typed key over the saved one', async () => {
        const stubs = service as unknown as PromptStubs;
        stubs.promptPasswordRequired = vi.fn(async () => 'tvly-typed-over-saved-123456');

        const result = await service.promptSearchServiceConfiguration({
            PLUGIN_TAVILY_API_KEY: 'tvly-saved-key-123456',
        });

        expect(result.tavilyApiKey).toBe('tvly-typed-over-saved-123456');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('still asks for a key and checks it when none is saved', async () => {
        const result = await service.promptSearchServiceConfiguration({});

        expect(result.tavilyApiKey).toBe('tvly-typed-new-key-123456');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
});
