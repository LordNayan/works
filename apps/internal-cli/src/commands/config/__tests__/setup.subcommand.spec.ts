import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('inquirer', () => ({ default: { prompt: vi.fn() } }));
vi.mock('ora', () => ({
    default: () => ({ start: () => ({ succeed: vi.fn(), fail: vi.fn() }) }),
}));
vi.mock('../prompts/git-prompt.service', () => ({ GitPromptService: class {} }));
vi.mock('../prompts/deployment-prompt.service', () => ({ DeploymentPromptService: class {} }));
vi.mock('../prompts/ai-provider-prompt.service', () => ({ AiProviderPromptService: class {} }));
vi.mock('../prompts/search-service-prompt.service', () => ({
    SearchServicePromptService: class {},
}));

import { SetupSubCommand } from '../setup.subcommand';
import { ConfigService } from '../../../config/config.service';
import type { PartialEverWorksConfig } from '../../../config/config.interface';

const answers = {
    git: {
        provider: 'github',
        gitToken: 'ghp_exampletoken1234567890',
        gitOwner: 'example-org',
        gitName: 'Example User',
        gitEmail: 'user@example.com',
    },
    deployment: { provider: 'ignore' },
    ai: {
        defaultProvider: 'openai',
        fallbackProviders: ['ollama'],
        providers: [
            {
                name: 'openai',
                apiKey: 'sk-example-openai-key',
                model: 'gpt-6.1-sol',
                temperature: 0.7,
                maxTokens: 8192,
            },
            {
                name: 'ollama',
                apiKey: '',
                model: 'qwen3.5',
                temperature: 0.7,
                maxTokens: 8192,
                baseUrl: 'http://localhost:11434/v1',
            },
        ],
    },
    search: {
        extractContentService: 'local',
        webSearchService: 'tavily',
        tavilyApiKey: 'tvly-example-key-123456',
    },
};

async function runSetup(): Promise<PartialEverWorksConfig> {
    const configService = new ConfigService();
    vi.spyOn(configService, 'configExists').mockResolvedValue(false);
    const saveConfig = vi.spyOn(configService, 'saveConfig').mockResolvedValue(undefined);

    const command = new SetupSubCommand(
        configService,
        { promptGitConfig: vi.fn().mockResolvedValue(answers.git) } as never,
        { promptDeploymentConfig: vi.fn().mockResolvedValue(answers.deployment) } as never,
        { promptAiProviderConfiguration: vi.fn().mockResolvedValue(answers.ai) } as never,
        { promptSearchServiceConfiguration: vi.fn().mockResolvedValue(answers.search) } as never,
    );
    await command.run();

    expect(saveConfig).toHaveBeenCalledTimes(1);
    return saveConfig.mock.calls[0][0];
}

function restoreEnvironment(original: NodeJS.ProcessEnv): void {
    for (const key of Object.keys(process.env)) {
        if (!(key in original)) {
            delete process.env[key];
        }
    }
    Object.assign(process.env, original);
}

describe('SetupSubCommand: the AI provider answers it saves', () => {
    const environment = { ...process.env };

    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(process, 'exit').mockImplementation((code) => {
            throw new Error(`process.exit(${code})`);
        });
    });

    afterEach(() => {
        restoreEnvironment(environment);
        vi.restoreAllMocks();
    });

    it('reach the environment the next time the CLI starts', async () => {
        const saved = await runSetup();

        const nextStart = new ConfigService();
        vi.spyOn(nextStart, 'loadConfig').mockResolvedValue(saved as never);
        await nextStart.loadConfigIntoEnv();

        expect(process.env.PLUGIN_OPENAI_API_KEY).toBe('sk-example-openai-key');
        expect(process.env.PLUGIN_OPENAI_DEFAULT_MODEL).toBe('gpt-6.1-sol');
        expect(process.env.PLUGIN_OLLAMA_BASE_URL).toBe('http://localhost:11434/v1');
        expect(process.env.PLUGIN_OLLAMA_DEFAULT_MODEL).toBe('qwen3.5');
    });

    it('count as configured providers for the validation', async () => {
        const saved = await runSetup();

        const validation = new ConfigService().validateConfig(saved);

        expect(validation.warnings).not.toContain(
            'No AI provider plugin configured. Set at least one PLUGIN_*_API_KEY.',
        );
    });
});
