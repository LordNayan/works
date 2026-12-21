import { PartialEverWorksConfig } from '../../../config/config.interface';

export interface AiProviderConfigKeys {
    apiKey: string;
    model: string;
    temperature: string;
    maxTokens: string;
    baseUrl: string;
}

export type AiProviderConfigField = keyof AiProviderConfigKeys;

/**
 * `PLUGIN_<ID>_<SETTING>`: the names `ConfigService.loadConfigIntoEnv` copies into the
 * environment when they are on its allow-list, and the names `config show`,
 * `config switch-ai` and `validateConfig` look for.
 */
export function aiProviderConfigKeys(providerName: string): AiProviderConfigKeys {
    const providerId = providerName.toUpperCase().replace(/-/g, '_');
    const prefix = `PLUGIN_${providerId}`;

    return {
        apiKey: `${prefix}_API_KEY`,
        model: `${prefix}_DEFAULT_MODEL`,
        temperature: `${prefix}_TEMPERATURE`,
        maxTokens: `${prefix}_MAX_TOKENS`,
        baseUrl: `${prefix}_BASE_URL`,
    };
}

/**
 * The names `config setup` saved before it used the loaded ones. Nothing loads them, but
 * a rerun of setup still offers their values, so a key typed into an older config file
 * is kept.
 */
function legacyAiProviderConfigKeys(providerName: string): AiProviderConfigKeys {
    const prefix = providerName.toUpperCase();

    return {
        apiKey: `${prefix}_API_KEY`,
        model: `${prefix}_MODEL`,
        temperature: `${prefix}_TEMPERATURE`,
        maxTokens: `${prefix}_MAX_TOKENS`,
        baseUrl: `${prefix}_BASE_URL`,
    };
}

export function readSavedAiProviderValue(
    config: PartialEverWorksConfig | null | undefined,
    providerName: string,
    field: AiProviderConfigField,
): string | undefined {
    if (!config) {
        return undefined;
    }

    const currentValue = config[aiProviderConfigKeys(providerName)[field]];
    if (currentValue !== undefined) {
        return currentValue;
    }

    return config[legacyAiProviderConfigKeys(providerName)[field]];
}
