import { getWorkCapabilities } from './work-capabilities.js';

export const DIRECTORY_CHAT_POSITIONS = [
	'sidebar-left', 'sidebar-right', 'floating-left', 'floating-right', 'page', 'canvas'
] as const;
export const CLASSIC_CHAT_POSITIONS = ['floating', 'sidebar', 'hero-takeover'] as const;
export const DIRECTORY_CHAT_CONNECTIONS = ['work-si', 'custom', 'template'] as const;

export interface DirectoryChatConfig {
	enabled: boolean;
	position: (typeof DIRECTORY_CHAT_POSITIONS)[number] | (typeof CLASSIC_CHAT_POSITIONS)[number];
	connection: (typeof DIRECTORY_CHAT_CONNECTIONS)[number];
	/** Public visitor URL. Only a custom connection accepts one from the editor. */
	endpoint?: string;
}

export interface DirectoryChatEditor {
	template: 'classic' | 'minimal';
	/** Missing when a site still inherits the template's activation policy. */
	config: Omit<DirectoryChatConfig, 'enabled'> & { enabled?: boolean };
	/** The server-approved public destination for this Work, never a private SI API. */
	workSiEndpoint?: string;
	needsReconnect: boolean;
}

export function canConfigureDirectoryChat(kind?: string | null, templateId?: string | null): boolean {
	const { repos } = getWorkCapabilities(kind);
	if (!repos.data || !repos.website) return false;
	if (templateId) return templateId === 'classic' || templateId === 'minimal';
	return ['default', 'directory', 'awesome-repo', 'store'].includes(kind || 'default');
}

/** Match both templates. A visitor sends a question without session credentials. */
export function isDirectoryChatEndpoint(value: unknown): value is string {
	if (typeof value !== 'string' || value.length > 2048 || /[\\\s?#]/.test(value)) return false;
	if (Array.from(value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return false;
	if (!/^\/(?!\/).+/.test(value) && !/^https:\/\/[^/]/i.test(value)) return false;
	if (/^https:\/\/[^/]*@/i.test(value)) return false;
	try {
		const url = new URL(value, 'https://directory.invalid');
		return !url.username && !url.password;
	} catch {
		return false;
	}
}
