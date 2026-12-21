import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
    type DeliveryResult,
    type StateMarkerPayload,
    StateMarkerService,
    WebhookDeliveryService,
    WebhookSubscriptionRepository,
} from '@ever-works/agent/onboarding';
import { OnboardingRequestRepository } from '@ever-works/agent/onboarding';
import type { OnboardingRequest } from '@ever-works/agent/entities';
import { GitFacadeService } from '@ever-works/agent/facades';
import { getErrorMessage } from '@ever-works/agent/utils';

export interface TerminalNotification {
    readonly onboardingId: string;
    readonly workId: string;
    readonly status: 'deployed' | 'failed' | 'rejected';
    readonly subdomain: string;
    readonly deploymentUrl?: string;
    readonly failureCode?: string;
    readonly failureMessage?: string;
}

export interface TerminalNotifyOptions {
    /** Also post to the active webhook subscriptions of the Work (off unless set to true). */
    readonly includeSubscriptions?: boolean;
}

export interface TerminalFanoutResult {
    readonly webhook?: DeliveryResult;
    readonly markerWritten: boolean;
}

/**
 * Fan-out for an onboarding's terminal status transition. Called by the
 * `work-onboarding.task` worker (queued T19) and any other producer that
 * marks a Work as `deployed`, `failed`, or `rejected`.
 *
 * Side effects (each best-effort, never throw out of this method):
 *   1. Resolve the OnboardingRequest row to find the agent's webhookUrl,
 *      subdomain, and (eventually) accountId-scoped webhook subscriptions.
 *   2. POST a signed webhook to the per-request URL when present, and to
 *      every active subscription URL when the caller asks for it.
 *   3. Commit `.works/state.json` to the manifest repo if the agent opted
 *      in by configuring the marker (always on at v1).
 *   4. Persist delivery result counters onto the WebhookSubscription row.
 *
 * The marker is written with the GitHub credential of the account that
 * registered the Work. It is skipped when no marker service is bound or that
 * account has no GitHub credential, and a failed write is logged, never thrown.
 */
@Injectable()
export class OnboardingTerminalService {
    private readonly logger = new Logger(OnboardingTerminalService.name);

    constructor(
        private readonly onboardingRepo: OnboardingRequestRepository,
        private readonly webhookSubs: WebhookSubscriptionRepository,
        private readonly delivery: WebhookDeliveryService,
        // An explicit token (C-9): `X | null` is emitted as `Object`, so a future binding (T9d) would
        // otherwise never arrive. Not bound today.
        @Optional()
        @Inject(StateMarkerService)
        private readonly stateMarker: StateMarkerService | null = null,
        @Optional()
        @Inject(GitFacadeService)
        private readonly gitFacade: GitFacadeService | null = null,
    ) {}

    async notify(
        input: TerminalNotification,
        options: TerminalNotifyOptions = {},
    ): Promise<TerminalFanoutResult> {
        const row = await this.onboardingRepo.findById(input.onboardingId);
        if (!row) {
            this.logger.warn(`onboarding.terminal.unknown id=${input.onboardingId}`);
            return { markerWritten: false };
        }

        const payload: StateMarkerPayload = {
            status: input.status,
            workId: input.workId,
            subdomain: input.subdomain,
            deploymentUrl: input.deploymentUrl,
            updatedAt: new Date().toISOString(),
            deliveryId: cryptoRandomUuid(),
            failureCode: input.failureCode,
            failureMessage: input.failureMessage,
        };

        let webhookResult: DeliveryResult | undefined;
        if (row.webhookUrl) {
            webhookResult = await this.deliverRegistrationWebhook(row.id, row.webhookUrl, payload);
        }

        const includeSubscriptions = options.includeSubscriptions === true;
        if (row.accountId && includeSubscriptions) {
            const subs = await this.webhookSubs.listActiveForWork(input.workId).catch(() => []);
            for (const sub of subs) {
                const result = await this.deliveryFor(sub.url, payload, sub.secretEncrypted);
                if (result.ok) {
                    await this.webhookSubs.markSuccess(sub.id).catch(() => {});
                } else {
                    const failures = await this.webhookSubs.incrementFailure(sub.id).catch(() => 0);
                    if (failures >= 6) {
                        await this.webhookSubs.markFailed(sub.id).catch(() => {});
                    }
                }
            }
        }

        let markerWritten = false;
        if (this.stateMarker) {
            markerWritten = await this.writeStateMarker(this.stateMarker, row, payload);
        }

        return { webhook: webhookResult, markerWritten };
    }

    /** A webhook that cannot be sent is logged and leaves the rest of the fan-out running. */
    private async deliverRegistrationWebhook(
        onboardingId: string,
        url: string,
        payload: StateMarkerPayload,
    ): Promise<DeliveryResult | undefined> {
        try {
            return await this.deliveryFor(url, payload);
        } catch (err) {
            this.logger.warn(
                `onboarding.terminal.webhook_failed id=${onboardingId} reason=${getErrorMessage(err)}`,
            );
            return undefined;
        }
    }

    private async writeStateMarker(
        stateMarker: StateMarkerService,
        row: OnboardingRequest,
        state: StateMarkerPayload,
    ): Promise<boolean> {
        try {
            const token = await this.registrantGitToken(row);
            if (!token) {
                this.logger.warn(
                    `onboarding.terminal.marker_skipped id=${row.id} reason=no_credential`,
                );
                return false;
            }
            await stateMarker.write({ repoUrl: row.repoUrlCanonical, token, state });
            return true;
        } catch (err) {
            this.logger.warn(
                `onboarding.terminal.marker_failed id=${row.id} reason=${getErrorMessage(err)}`,
            );
            return false;
        }
    }

    private async registrantGitToken(row: OnboardingRequest): Promise<string | null> {
        if (!row.accountId || !this.gitFacade) {
            return null;
        }
        return this.gitFacade.getAccessToken({ providerId: 'github', userId: row.accountId });
    }

    /** Test seam — the per-request webhook uses a per-account secret in the
     * full implementation. For the per-request hook supplied during
     * registration we use a deterministic placeholder until T10 wires the
     * encrypted secret store; the agent verifies with the same value
     * returned in the registration response (future). */
    private async deliveryFor(
        url: string,
        payload: StateMarkerPayload,
        secret = this.resolveFallbackSecret(),
    ): Promise<DeliveryResult> {
        return this.delivery.deliver({
            url,
            secret,
            event: 'onboarding.terminal',
            payload: payload as unknown as Record<string, unknown>,
        });
    }

    /**
     * Resolve the HMAC signing secret for the per-request onboarding webhook
     * when no per-subscription secret is supplied.
     *
     * Security: never sign with a hardcoded, source-visible secret in a
     * deployed environment. If `WEBHOOK_FALLBACK_SECRET` is set it must carry
     * real entropy (>= 32 chars, mirroring `config.auth.secret`); a missing or
     * weak value is fatal in production/staging so signatures cannot be forged
     * with the well-known dev placeholder. Only the explicit local dev/test
     * envs fall back to a static string so the fan-out still runs there.
     */
    private resolveFallbackSecret(): string {
        const secret = process.env.WEBHOOK_FALLBACK_SECRET;
        const env = process.env.NODE_ENV;
        const isLocalEnv =
            env === 'development' || env === 'test' || env === undefined || env === '';

        if (secret && secret.length >= 32) {
            return secret;
        }
        if (!isLocalEnv) {
            throw new Error(
                'WEBHOOK_FALLBACK_SECRET must be set to at least 32 characters of high-entropy ' +
                    'material outside local dev/test. Refusing to sign onboarding webhooks with a ' +
                    'source-visible placeholder, which would let any reader forge valid signatures.',
            );
        }
        // Local dev/test only: a short or unset secret degrades to a static
        // placeholder so the fan-out is exercisable without configuration.
        return secret ?? 'ever-works-dev-secret';
    }
}

function cryptoRandomUuid(): string {
    // Imported lazily so this file is also usable in environments where
    // the @nestjs lifecycle imports it before crypto is hot-loaded.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('node:crypto').randomUUID();
}
