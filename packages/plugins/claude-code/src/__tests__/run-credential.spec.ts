import { describe, expect, it } from 'vitest';
import type { SettingSource } from '@ever-works/plugin';

import { authModeForEnv, resolveAuthEnv, resolveAuthMode } from '../utils/pipeline-helpers.js';
import { describeRunCredential } from '../utils/run-credential.js';

describe('describeRunCredential', () => {
	it.each<[SettingSource, string]>([
		['work', 'set on this Work'],
		['user', "set in the member's own settings"],
		['admin', 'set for the whole installation by its admin'],
		['env', "set in the installation's environment"],
		['platform', 'provided to the installation by Ever Platform']
	])('names the subscription token and where it came from (%s)', (source, label) => {
		expect(
			describeRunCredential({ servedBy: 'subscription', billingMode: undefined, sources: { oauthToken: source } })
		).toEqual({ level: 'info', message: `This run uses the Claude subscription token (OAuth), ${label}.` });
	});

	it('names the API key and reads the source of the apiKey setting', () => {
		expect(
			describeRunCredential({
				servedBy: 'api-key',
				billingMode: 'api-key',
				sources: { apiKey: 'user', oauthToken: 'env' }
			})
		).toEqual({ level: 'info', message: "This run uses the Anthropic API key, set in the member's own settings." });
	});

	it('warns when Billing Mode "api-key" falls back to a subscription token set for the installation', () => {
		const settings = { authMode: 'api-key', oauthToken: 'installation-token' };
		const servedBy = authModeForEnv(resolveAuthEnv(settings));

		const log = describeRunCredential({
			servedBy,
			billingMode: resolveAuthMode(settings),
			sources: { oauthToken: 'env', authMode: 'user' }
		});

		expect(log.level).toBe('warn');
		expect(log.message).toBe(
			"This run uses the Claude subscription token (OAuth), set in the installation's environment. " +
				'Billing Mode is "api-key", but no API key is set, so the run is billed to that token\'s Claude plan instead of per token.'
		);
	});

	it('says the source is not known when the host gave none', () => {
		expect(describeRunCredential({ servedBy: 'subscription', billingMode: undefined, sources: {} }).message).toBe(
			'This run uses the Claude subscription token (OAuth), source not known.'
		);
		expect(
			describeRunCredential({
				servedBy: 'api-key',
				billingMode: undefined,
				sources: { apiKey: 'somewhere-new' as SettingSource }
			}).message
		).toBe('This run uses the Anthropic API key, source not known.');
	});

	it('warns when the run has no credential', () => {
		expect(describeRunCredential({ servedBy: undefined, billingMode: 'subscription', sources: {} })).toEqual({
			level: 'warn',
			message: 'Billing Mode is "subscription" and no subscription token is set, so this run has no credential.'
		});
		expect(describeRunCredential({ servedBy: undefined, billingMode: undefined, sources: {} })).toEqual({
			level: 'warn',
			message: 'No Claude Code credential is set for this run: no subscription token and no API key.'
		});
	});
});
