import { describe, expect, it, vi } from 'vitest';

import type { PluginContext } from '../../contracts/plugin-context.interface.js';
import type { ResolvedSettings, SettingScope, SettingSource } from '../../settings/settings.types.js';
import { resolveScopedSettings, resolveScopedSettingSources } from '../runtime/state.js';

const USER_ID = 'member-1';
const WORK_ID = 'work-1';

function resolved(entries: Record<string, [unknown, SettingSource]>): ResolvedSettings {
	const out: ResolvedSettings = {};
	for (const [key, [value, source]] of Object.entries(entries)) {
		out[key] = { key, value, source, isFallback: source !== 'work' && source !== 'user' };
	}
	return out;
}

function valuesOf(settings: ResolvedSettings): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, setting] of Object.entries(settings)) {
		out[key] = setting.value;
	}
	return out;
}

/** A host whose `getSettings` answers exactly the values of its `getResolvedSettings`, as the agent's does. */
function contextResolving(byScope: Record<'user' | 'work', ResolvedSettings>): PluginContext {
	const read = (scope?: SettingScope): ResolvedSettings => byScope[scope as 'user' | 'work'];
	return {
		logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
		getSettings: vi.fn((scope?: SettingScope) => Promise.resolve(valuesOf(read(scope)))),
		getResolvedSettings: vi.fn((scope?: SettingScope) => Promise.resolve(read(scope)))
	} as unknown as PluginContext;
}

describe('resolveScopedSettingSources', () => {
	it('names the source of the value resolveScopedSettings answers, key by key', async () => {
		const byScope = {
			user: resolved({
				oauthToken: ['member-token', 'user'],
				apiKey: ['member-key', 'user'],
				model: [undefined, 'default']
			}),
			work: resolved({
				oauthToken: ['installation-token', 'env'],
				apiKey: [null, 'default'],
				model: ['opus', 'work']
			})
		};
		const context = contextResolving(byScope);

		const settings = await resolveScopedSettings(context, USER_ID, WORK_ID);
		const sources = await resolveScopedSettingSources(context, USER_ID, WORK_ID);

		expect(sources).toEqual({ oauthToken: 'env', apiKey: 'user', model: 'work' });
		for (const key of Object.keys(sources)) {
			let expected = byScope.work[key];
			if (sources[key] === 'user') {
				expected = byScope.user[key];
			}
			expect(settings[key]).toBe(expected.value);
		}
	});

	it('keeps the member as the source when the Work resolves nothing for that key', async () => {
		const context = contextResolving({
			user: resolved({ apiKey: ['member-key', 'user'] }),
			work: resolved({})
		});

		await expect(resolveScopedSettingSources(context, USER_ID, WORK_ID)).resolves.toEqual({ apiKey: 'user' });
	});

	it('answers sources only, never a value', async () => {
		const context = contextResolving({
			user: resolved({ apiKey: ['sk-ant-member-secret', 'user'] }),
			work: resolved({ oauthToken: ['sk-ant-oat-installation-secret', 'admin'] })
		});

		const sources = await resolveScopedSettingSources(context, USER_ID, WORK_ID);

		expect(JSON.stringify(sources)).not.toContain('secret');
		expect(Object.values(sources).sort()).toEqual(['admin', 'user']);
	});

	it('answers an empty map without a host or without source information', async () => {
		const withoutSources = { getSettings: vi.fn() } as unknown as PluginContext;
		const answeringNothing = { getResolvedSettings: vi.fn() } as unknown as PluginContext;

		await expect(resolveScopedSettingSources(null, USER_ID, WORK_ID)).resolves.toEqual({});
		await expect(resolveScopedSettingSources(withoutSources, USER_ID, WORK_ID)).resolves.toEqual({});
		await expect(resolveScopedSettingSources(answeringNothing, USER_ID, WORK_ID)).resolves.toEqual({});
	});

	it('answers no source at all when one read comes back malformed', async () => {
		const context = {
			logger: { warn: vi.fn() },
			getResolvedSettings: vi.fn((scope?: SettingScope) => {
				if (scope === 'user') {
					return Promise.resolve(resolved({ apiKey: ['member-key', 'user'] }));
				}
				return Promise.resolve({ oauthToken: null });
			})
		} as unknown as PluginContext;

		await expect(resolveScopedSettingSources(context, USER_ID, WORK_ID)).resolves.toEqual({});
	});

	it('answers an empty map and warns when the read fails', async () => {
		const warn = vi.fn();
		const context = {
			logger: { warn },
			getResolvedSettings: vi.fn().mockRejectedValue(new Error('database unavailable'))
		} as unknown as PluginContext;

		await expect(resolveScopedSettingSources(context, USER_ID, WORK_ID)).resolves.toEqual({});
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('database unavailable'));
	});
});
