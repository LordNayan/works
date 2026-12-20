import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { CACHE_MANAGER, type Cache } from '@nestjs/cache-manager';
import { config } from '../config';
import { PluginSecretEncService } from '../plugins/services/plugin-secret-enc.service';
import {
    findGitHubAppOrganizationInstallation,
    requestGitHubAppInstallationAccessTokenDetails,
    type GitHubAppCredentials,
    type GitHubAppOrganizationInstallation,
} from '../utils/github-app.utils';

/** A kept token is replaced this long before it expires, so no call starts with a dying one. */
const RENEW_BEFORE_EXPIRY_MS = 10 * 60_000;
/** GitHub expires an installation token within the hour. Used when it names no expiry. */
const DEFAULT_TOKEN_LIFE_MS = 55 * 60_000;
/** How long an organization without the App is left alone before GitHub is asked again. */
const NOT_INSTALLED_RETRY_MS = 10 * 60_000;
/** The same after a failed request, which is usually over sooner. */
const FAILURE_RETRY_MS = 60_000;
const GITHUB_TIMEOUT_MS = 10_000;
const SHARED_CACHE_PREFIX = 'service-github-app-token';
/** Bound on the per-organization maps: a call can name any repository owner. */
const MAX_ORGANIZATIONS = 500;

interface KeptToken {
    readonly token: string;
    readonly expiresAtMs: number;
}

/**
 * The platform's own GitHub credential, per organization: an installation token of the service
 * GitHub App (`config.everWorks.serviceGitHubApp`).
 *
 * `tokenFor` answers `null` when the App is not configured, not installed on the organization, or
 * GitHub refuses a token. The caller then uses the personal token it used before the App existed,
 * and the reason is logged once per organization until it changes.
 *
 * A token is kept in memory and, encrypted, in the shared `CACHE_MANAGER`, so the API replicas and
 * the workers use one token. Without `PLUGIN_SECRET_ENCRYPTION_KEY` it stays in memory only.
 */
@Injectable()
export class ServiceGitHubAppTokenService {
    private readonly logger = new Logger(ServiceGitHubAppTokenService.name);
    private readonly encryption = new PluginSecretEncService();
    private readonly kept = new Map<string, KeptToken>();
    private readonly retryAt = new Map<string, number>();
    private readonly inFlight = new Map<string, Promise<string | null>>();
    private readonly lastReported = new Map<string, string>();

    constructor(@Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache) {}

    /** A token for `organization`'s repositories, or `null`: use the personal token. */
    async tokenFor(organization: string | null | undefined): Promise<string | null> {
        const owner = (organization ?? '').trim().toLowerCase();
        if (!owner) return null;
        const credentials = this.credentials();
        if (!credentials) return null;

        const key = `${credentials.appId}:${owner}`;
        const kept = this.kept.get(key);
        if (kept && hasLifeLeft(kept)) return kept.token;
        if ((this.retryAt.get(key) ?? 0) > Date.now()) return null;

        const pending = this.inFlight.get(key);
        if (pending) return pending;
        const request = this.obtain(key, owner, credentials).finally(() => {
            this.inFlight.delete(key);
        });
        this.inFlight.set(key, request);
        return request;
    }

    private credentials(): GitHubAppCredentials | null {
        const appId = config.everWorks.serviceGitHubApp.getAppId();
        const privateKey = config.everWorks.serviceGitHubApp.getPrivateKey();
        if (appId && privateKey) return { appId, privateKey };
        if (appId || privateKey) {
            this.report(
                'configuration',
                'warn',
                'Service GitHub App is half configured: set both EVER_WORKS_SERVICE_GITHUB_APP_ID ' +
                    'and EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY. ' +
                    'The personal token is used instead.',
            );
        }
        return null;
    }

    private async obtain(
        key: string,
        owner: string,
        credentials: GitHubAppCredentials,
    ): Promise<string | null> {
        const shared = await this.readShared(key);
        if (shared) return this.use(key, owner, shared);

        try {
            const installation = await findGitHubAppOrganizationInstallation(
                owner,
                credentials,
                AbortSignal.timeout(GITHUB_TIMEOUT_MS),
            );
            if (installation.status !== 'installed') {
                const reason = unavailableReason(installation.status);
                return this.fallBack(key, owner, reason, NOT_INSTALLED_RETRY_MS);
            }
            const minted = await requestGitHubAppInstallationAccessTokenDetails(
                installation.installationId,
                credentials,
                undefined,
                AbortSignal.timeout(GITHUB_TIMEOUT_MS),
            );
            const token: KeptToken = {
                token: minted.token,
                expiresAtMs: expiryOf(minted.expiresAt),
            };
            await this.writeShared(key, token);
            return this.use(key, owner, token);
        } catch (error) {
            return this.fallBack(key, owner, failureReason(error), FAILURE_RETRY_MS);
        }
    }

    private use(key: string, owner: string, token: KeptToken): string {
        remember(this.kept, key, token);
        this.retryAt.delete(key);
        this.report(key, 'log', `Service GitHub App is in use for "${owner}".`);
        return token.token;
    }

    private fallBack(key: string, owner: string, reason: string, retryMs: number): null {
        this.kept.delete(key);
        remember(this.retryAt, key, Date.now() + retryMs);
        this.report(
            key,
            'warn',
            `Service GitHub App gives no token for "${owner}" (${reason}). ` +
                'The personal token is used instead.',
        );
        return null;
    }

    /** One line per organization, and the next one only when the answer changes. */
    private report(key: string, level: 'log' | 'warn', message: string): void {
        if (this.lastReported.get(key) === message) return;
        remember(this.lastReported, key, message);
        this.logger[level](message);
    }

    private async readShared(key: string): Promise<KeptToken | null> {
        if (!this.cache || !this.encryption.isEnabled()) return null;
        try {
            const entry = await this.cache.get<Partial<KeptToken>>(sharedKey(key));
            if (typeof entry?.token !== 'string' || typeof entry.expiresAtMs !== 'number') {
                return null;
            }
            const token: KeptToken = {
                token: this.encryption.decryptValue(entry.token),
                expiresAtMs: entry.expiresAtMs,
            };
            return hasLifeLeft(token) ? token : null;
        } catch {
            // Another process may encrypt with another key: mint a token instead.
            return null;
        }
    }

    private async writeShared(key: string, token: KeptToken): Promise<void> {
        const reuseMs = token.expiresAtMs - RENEW_BEFORE_EXPIRY_MS - Date.now();
        if (!this.cache || !this.encryption.isEnabled() || reuseMs <= 0) return;
        try {
            const entry: KeptToken = {
                token: this.encryption.encryptValue(token.token),
                expiresAtMs: token.expiresAtMs,
            };
            await this.cache.set(sharedKey(key), entry, reuseMs);
        } catch {
            // The token still works in this process; the others mint their own.
        }
    }
}

function sharedKey(key: string): string {
    return `${SHARED_CACHE_PREFIX}:${key}`;
}

function hasLifeLeft(token: KeptToken): boolean {
    return token.expiresAtMs - RENEW_BEFORE_EXPIRY_MS > Date.now();
}

function expiryOf(expiresAt: string | null): number {
    const parsed = expiresAt ? Date.parse(expiresAt) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : Date.now() + DEFAULT_TOKEN_LIFE_MS;
}

function unavailableReason(status: GitHubAppOrganizationInstallation['status']): string {
    if (status === 'suspended') return 'its installation is suspended';
    return 'it is not installed on this organization';
}

/** What went wrong, from fixed texts: GitHub's answer and the key never reach the log. */
function failureReason(error: unknown): string {
    const { name, message, code } = (error ?? {}) as Partial<NodeJS.ErrnoException>;
    if (name === 'TimeoutError') return 'GitHub did not answer in time';
    const status = /: (\d{3})\b/.exec(message ?? '')?.[1];
    if (status) return `GitHub answered ${status}`;
    const isKeyProblem = /^ERR_(OSSL|CRYPTO)/.test(code ?? '');
    if (isKeyProblem) return 'its private key cannot be read';
    return 'the request failed';
}

function remember<T>(map: Map<string, T>, key: string, value: T): void {
    map.delete(key);
    if (map.size >= MAX_ORGANIZATIONS) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
    }
    map.set(key, value);
}
