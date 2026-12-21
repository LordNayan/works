jest.mock('../mail/templates', () => ({
    inspectTemplatesDir: () => ({ ok: true }),
}));

import * as fs from 'fs';
import * as path from 'path';
import { detectInformationalServices } from './service-detection';

const PLUGINS_DIR = path.resolve(__dirname, '../../../../packages/plugins');

/** The `x-envVar` API key names the AI provider plugins declare in their sources. */
function apiKeyEnvVarsReadByAiProviderPlugins(): string[] {
    const names = new Set<string>();
    for (const entry of fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
        const manifestPath = path.join(PLUGINS_DIR, entry.name, 'package.json');
        if (!entry.isDirectory() || !fs.existsSync(manifestPath)) continue;
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (manifest.everworks?.plugin?.category !== 'ai-provider') continue;
        collectApiKeyEnvVars(path.join(PLUGINS_DIR, entry.name, 'src'), names);
    }
    return [...names].sort();
}

function collectApiKeyEnvVars(dir: string, out: Set<string>): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            collectApiKeyEnvVars(fullPath, out);
            continue;
        }
        const isSource = entry.name.endsWith('.ts') && !/\.(spec|test)\.ts$/.test(entry.name);
        if (!isSource) continue;
        const source = fs.readFileSync(fullPath, 'utf8');
        for (const match of source.matchAll(/'x-envVar':\s*'([A-Z0-9_]+_API_KEY)'/g)) {
            out.add(match[1]);
        }
    }
}

const aiProvider = () => detectInformationalServices().find((s) => s.key === 'ai_provider');

describe('detectInformationalServices: ai_provider', () => {
    const NAMES = [
        'PLUGIN_OPENROUTER_API_KEY',
        'PLUGIN_VERCEL_AI_GATEWAY_API_KEY',
        'PLUGIN_MISTRAL_API_KEY',
        'XAI_API_KEY',
        'OPENAI_API_KEY',
        'ANTHROPIC_API_KEY',
    ];
    const saved: Record<string, string | undefined> = {};

    beforeEach(() => {
        for (const name of NAMES) {
            saved[name] = process.env[name];
            delete process.env[name];
        }
    });

    afterEach(() => {
        for (const name of NAMES) {
            if (saved[name] === undefined) delete process.env[name];
            else process.env[name] = saved[name];
        }
    });

    it('is disabled when no AI provider key is set', () => {
        expect(aiProvider()).toEqual({ key: 'ai_provider', configured: false, mode: 'disabled' });
    });

    it.each([
        'PLUGIN_OPENROUTER_API_KEY',
        'PLUGIN_VERCEL_AI_GATEWAY_API_KEY',
        'PLUGIN_MISTRAL_API_KEY',
        'XAI_API_KEY',
    ])('is enabled by %s, which a provider plugin reads', (name) => {
        process.env[name] = 'sk-example';
        expect(aiProvider()).toEqual({ key: 'ai_provider', configured: true, mode: 'enabled' });
    });

    // The OpenAI and Anthropic plugins read their key from plugin settings only.
    it.each(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY'])('is not enabled by %s alone', (name) => {
        process.env[name] = 'sk-example';
        expect(aiProvider()).toEqual({ key: 'ai_provider', configured: false, mode: 'disabled' });
    });

    it('ignores a blank key', () => {
        process.env.PLUGIN_OPENROUTER_API_KEY = '   ';
        expect(aiProvider()?.configured).toBe(false);
    });

    it('counts every API key variable an AI provider plugin declares', () => {
        const declared = apiKeyEnvVarsReadByAiProviderPlugins();
        expect(declared).toContain('PLUGIN_OPENROUTER_API_KEY');
        for (const name of declared) {
            const before = process.env[name];
            process.env[name] = 'sk-example';
            expect({ name, configured: aiProvider()?.configured }).toEqual({
                name,
                configured: true,
            });
            if (before === undefined) delete process.env[name];
            else process.env[name] = before;
        }
    });
});
