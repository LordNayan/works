import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { getBuildInfo } from '../../health/build-info';
import { versionAndChannel } from '../../instance-stats/instance-stats.mapping';

const denied = () => new ServiceUnavailableException('Company SI authorization unavailable.');
const seconds = () => Math.floor(Date.now() / 1000);

type TokenSource = (
    link: string,
    person: { local: { member_id: string } },
    authority: { instanceToken: string; apiUrl: string },
) => Promise<unknown>;

interface Authority {
    platform: string;
    service: string;
    link: string;
    memberId: string;
    instanceToken: string;
    signal: AbortSignal;
    transport: typeof fetch;
}

/** Never silently downgrade when the selected SDK lacks the app credential operation. */
export async function sdkAppToken(input: Authority) {
    let phase = 'initialization';
    try {
        input.signal.throwIfAborted();
        const { createEverPlatformClient } = await import('@ever-co/connect-sdk');
        const client = createEverPlatformClient({
            baseUrl: input.platform,
            userAgentProduct: {
                product: 'works',
                version: versionAndChannel(getBuildInfo().version).version,
            },
            timeouts: { writeMs: 8000 },
            fetch: (url, opts) => {
                input.signal.throwIfAborted();
                const signal = opts?.signal
                    ? AbortSignal.any([input.signal, opts.signal])
                    : input.signal;
                return input.transport(url, {
                    ...opts,
                    signal,
                    credentials: 'omit',
                    cache: 'no-store',
                    redirect: 'error',
                });
            },
        });
        // The current installation client predates this additive route.
        const links: { siAppToken?: TokenSource } = client.instances.tenantLinks as {
            siAppToken?: TokenSource;
        };
        phase = 'capability check';
        if (typeof links.siAppToken !== 'function') throw denied();
        phase = 'exchange';
        const result = await links.siAppToken(
            input.link,
            { local: { member_id: input.memberId } },
            { instanceToken: input.instanceToken, apiUrl: input.service },
        );
        input.signal.throwIfAborted();
        return result;
    } catch {
        // An SDK error can include the issuer response or a request credential.
        if (!input.signal.aborted)
            Logger.warn(`Company SI SDK ${phase} failed.`, 'CompanySiClient');
        throw denied();
    }
}

function isBearer(token: unknown): token is string {
    return (
        typeof token === 'string' &&
        token.length <= 16384 &&
        /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(token)
    );
}

/** Short-lived server capability. SI verifies the signature, person, tie and exact scope. */
export function appGrant(input: unknown, service: string) {
    if (!input || typeof input !== 'object' || Object.keys(input).length !== 3) throw denied();
    const { api_url, token, expires_at } = input as Record<string, unknown>;
    const now = seconds();
    if (
        api_url !== service ||
        !isBearer(token) ||
        typeof expires_at !== 'number' ||
        !Number.isSafeInteger(expires_at) ||
        expires_at <= now ||
        expires_at > now + 300
    )
        throw denied();
    const live = () => seconds() < expires_at;
    const requireLive = () => {
        if (!live()) throw denied();
    };
    return {
        live,
        requireLive,
        path: service + '/v1/app-clients/runs',
        bearer: () => {
            requireLive();
            return token;
        },
    };
}

export type AppGrant = ReturnType<typeof appGrant>;
