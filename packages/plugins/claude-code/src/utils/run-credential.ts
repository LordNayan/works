import type { SettingSource } from '@ever-works/plugin';
import type { ClaudeAuthMode } from './subprocess-env.js';

const CREDENTIAL_LABEL: Readonly<Record<ClaudeAuthMode, string>> = {
	subscription: 'the Claude subscription token (OAuth)',
	'api-key': 'the Anthropic API key'
};

const CREDENTIAL_SETTING_KEY: Readonly<Record<ClaudeAuthMode, string>> = {
	subscription: 'oauthToken',
	'api-key': 'apiKey'
};

const SOURCE_LABEL: ReadonlyMap<string, string> = new Map([
	['work', 'set on this Work'],
	['user', "set in the member's own settings"],
	['admin', 'set for the whole installation by its admin'],
	['env', "set in the installation's environment"],
	['platform', 'provided to the installation by Ever Platform'],
	['default', 'from the plugin default']
]);

const UNKNOWN_SOURCE_LABEL = 'source not known';

export interface RunCredentialInput {
	/** The credential the run's environment carries: `authModeForEnv(resolveAuthEnv(settings))`. */
	readonly servedBy: ClaudeAuthMode | undefined;
	/** The Billing Mode setting: `resolveAuthMode(settings)`. */
	readonly billingMode: ClaudeAuthMode | undefined;
	/** Where each setting came from: `resolveScopedSettingSources`. */
	readonly sources: Readonly<Record<string, SettingSource>>;
}

export interface RunCredentialLog {
	readonly level: 'info' | 'warn';
	readonly message: string;
}

function describeSource(servedBy: ClaudeAuthMode, sources: Readonly<Record<string, SettingSource>>): string {
	const settingKey = CREDENTIAL_SETTING_KEY[servedBy];
	if (!Object.prototype.hasOwnProperty.call(sources, settingKey)) {
		return UNKNOWN_SOURCE_LABEL;
	}
	return SOURCE_LABEL.get(sources[settingKey]) ?? UNKNOWN_SOURCE_LABEL;
}

function describeMissingCredential(billingMode: ClaudeAuthMode | undefined): RunCredentialLog {
	if (billingMode === 'subscription') {
		return {
			level: 'warn',
			message: 'Billing Mode is "subscription" and no subscription token is set, so this run has no credential.'
		};
	}
	return {
		level: 'warn',
		message: 'No Claude Code credential is set for this run: no subscription token and no API key.'
	};
}

/**
 * The run log line that says which credential serves a Claude Code run and
 * where it came from. It names the credential and its source only, never
 * the secret, and turns to a warning when Billing Mode "api-key" falls back
 * to the subscription token.
 */
export function describeRunCredential({ servedBy, billingMode, sources }: RunCredentialInput): RunCredentialLog {
	if (servedBy === undefined) {
		return describeMissingCredential(billingMode);
	}

	const credential = CREDENTIAL_LABEL[servedBy];
	const source = describeSource(servedBy, sources);
	const message = `This run uses ${credential}, ${source}.`;

	const fellBackToSubscription = billingMode === 'api-key' && servedBy === 'subscription';
	if (fellBackToSubscription) {
		return {
			level: 'warn',
			message: `${message} Billing Mode is "api-key", but no API key is set, so the run is billed to that token's Claude plan instead of per token.`
		};
	}
	return { level: 'info', message };
}
