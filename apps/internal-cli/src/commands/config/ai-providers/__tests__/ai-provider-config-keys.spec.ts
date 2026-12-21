import { describe, it, expect } from 'vitest';
import { aiProviderConfigKeys, readSavedAiProviderValue } from '../ai-provider-config-keys';

describe('aiProviderConfigKeys', () => {
    it('names each value after the plugin setting it feeds', () => {
        expect(aiProviderConfigKeys('openai')).toEqual({
            apiKey: 'PLUGIN_OPENAI_API_KEY',
            model: 'PLUGIN_OPENAI_DEFAULT_MODEL',
            temperature: 'PLUGIN_OPENAI_TEMPERATURE',
            maxTokens: 'PLUGIN_OPENAI_MAX_TOKENS',
            baseUrl: 'PLUGIN_OPENAI_BASE_URL',
        });
    });

    it('turns a hyphen in the provider name into an underscore', () => {
        expect(aiProviderConfigKeys('lm-studio').baseUrl).toBe('PLUGIN_LM_STUDIO_BASE_URL');
    });
});

describe('readSavedAiProviderValue', () => {
    it('reads the value saved under the loaded name', () => {
        const config = { PLUGIN_OPENROUTER_API_KEY: 'sk-or-current' };

        expect(readSavedAiProviderValue(config, 'openrouter', 'apiKey')).toBe('sk-or-current');
    });

    it('falls back to the name an older setup saved', () => {
        const config = {
            OPENAI_API_KEY: 'sk-old',
            OPENAI_MODEL: 'gpt-6.1-sol',
            OPENAI_TEMPERATURE: '0.3',
            OPENAI_MAX_TOKENS: '2048',
            'LM-STUDIO_BASE_URL': 'http://localhost:1234/v1',
        };

        expect(readSavedAiProviderValue(config, 'openai', 'apiKey')).toBe('sk-old');
        expect(readSavedAiProviderValue(config, 'openai', 'model')).toBe('gpt-6.1-sol');
        expect(readSavedAiProviderValue(config, 'openai', 'temperature')).toBe('0.3');
        expect(readSavedAiProviderValue(config, 'openai', 'maxTokens')).toBe('2048');
        expect(readSavedAiProviderValue(config, 'lm-studio', 'baseUrl')).toBe(
            'http://localhost:1234/v1',
        );
    });

    it('prefers the loaded name when both are saved', () => {
        const config = { PLUGIN_GROQ_API_KEY: 'gsk-current', GROQ_API_KEY: 'gsk-old' };

        expect(readSavedAiProviderValue(config, 'groq', 'apiKey')).toBe('gsk-current');
    });

    it('answers undefined without a config file', () => {
        expect(readSavedAiProviderValue(null, 'openai', 'apiKey')).toBeUndefined();
    });
});
