import { appGrant, sdkAppToken, type AppGrant } from './company-si-authority';
import { DISPLAY_ONLY_CONTEXT } from '@ever-works/contracts';
import { readCompanyStream, type Run } from './company-si-stream';
import {
    BadRequestException,
    ConflictException,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { catalogVerifier } from './company-si-feed-receipt';
import { CompanyReplyReceipt } from './company-si-receipt';
import {
    CatalogClockSkew,
    CompanyCatalog,
    type CompanyFeed,
    type ReadCatalog,
} from './company-si-feed';
import { setTimeout as delay } from 'node:timers/promises';

export type CompanyIdentity = {
    organizationId: string;
    tenantId: string;
    link: string;
    everOrgId: string;
    memberId: string;
};
type CompanyRoute = Omit<CompanyIdentity, 'memberId'> & {
    platform: string;
    service: string;
    instanceTokenEnv: string;
    adminTokenEnv?: string;
    feed?: CompanyFeed;
};
type Profile = { scope: string; profile: string };
type Selection = { profiles: Profile[]; links: string[] };
type Approval = { revision: number; policy: string; selected: Selection };
type Policy = Approval & { available: Selection };
const invalid = () => new BadRequestException('Invalid Company SI request.');
const unavailable = () =>
    new ServiceUnavailableException('Company SI could not complete this request.');
const absent = () => new NotFoundException('Company SI is not available for this organization.');
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(s);
function pinned(s: string) {
    try {
        const url = new URL(s);
        return (
            url.origin === s &&
            (url.protocol === 'https:' ||
                ((process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development') &&
                    url.protocol === 'http:' &&
                    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
        );
    } catch {
        return false;
    }
}
function routeFor(identity: CompanyIdentity, env: NodeJS.ProcessEnv) {
    if (env.EVER_COMPANY_SI_ENABLED !== 'true') throw absent();
    let rows: CompanyRoute[];
    try {
        rows = JSON.parse(env.EVER_COMPANY_SI_BINDINGS ?? '[]');
    } catch {
        throw absent();
    }
    if (!Array.isArray(rows)) throw absent();
    const matches = rows.filter((row) => row && row.organizationId === identity.organizationId);
    const route = matches[0];
    if (
        matches.length !== 1 ||
        !matchesLink(route, identity) ||
        !pinned(route.platform) ||
        !pinned(route.service)
    )
        throw absent();
    return route;
}

function allowed(p: Profile, scope: string) {
    return p && p.scope === scope && id(p.profile);
}

function matchesLink(route: CompanyRoute, identity: CompanyIdentity) {
    return (
        route.tenantId === identity.tenantId &&
        route.link === identity.link &&
        route.everOrgId === identity.everOrgId &&
        id(route.link) &&
        id(route.everOrgId)
    );
}

async function checkCatalogClock(response: Response, endpoint: string, body?: object) {
    const signed = endpoint.endsWith('/v1/ingest/confirmations');
    if (response.status === 422 && (signed || endpoint.endsWith('/v1/ingest/deliveries'))) {
        const delivery = signed ? (body as { delivery?: object })?.delivery : body;
        const observed = (delivery as { observed_at?: number })?.observed_at;
        if (typeof observed !== 'number' || !Number.isSafeInteger(observed)) return;
        const wait = response.headers.get('retry-after');
        if (wait !== null) {
            if (wait !== '1' && wait !== '2' && wait !== '3') return;
            const reason = await boundedJson<{ code?: string }>(response, 1024);
            if (reason?.code !== 'future_observation') throw unavailable();
            throw new CatalogClockSkew(wait === '1' ? 1 : wait === '2' ? 2 : 3);
        }
        if (signed) return;
        // Older receivers can only signal a single second via their HTTP Date header.
        const clock = Date.parse(response.headers.get('date') ?? '');
        if (observed * 1000 === clock + 1000) {
            await response.body?.cancel();
            throw new CatalogClockSkew(1);
        }
    }
}

async function responseJson<T>(response: Response): Promise<T> {
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        if (response.status === 409)
            throw new ConflictException('Refresh Company SI settings before changing them.');
        throw unavailable();
    }
    return boundedJson<T>(response, 131072);
}

async function boundedJson<T>(response: Response, limit: number): Promise<T> {
    if (!response.body) throw unavailable();
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) {
            await reader.cancel();
            throw unavailable();
        }
        chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function questionText(input: unknown) {
    if (
        !input ||
        typeof input !== 'object' ||
        Object.keys(input).length !== 1 ||
        !('question' in input) ||
        typeof input.question !== 'string' ||
        input.question.length > 1000 ||
        !input.question.trim()
    )
        throw invalid();
    return input.question.trim();
}

function groundedResult(run: Run) {
    const evidence = [];
    for (const row of Array.isArray(run.evidence) ? run.evidence.slice(0, 12) : []) {
        if (
            typeof row?.source === 'string' &&
            typeof row.record_id === 'string' &&
            Number.isSafeInteger(row.observed_at)
        ) {
            evidence.push({
                source: row.source,
                recordId: row.record_id,
                observedAt: row.observed_at,
            });
        }
    }
    const answer =
        evidence.length && typeof run.answer === 'string' ? run.answer.slice(0, 16000) : '';
    return { answer, evidence };
}

function assertPolicy(policy: Policy, link: string) {
    if (
        !Array.isArray(policy?.available?.profiles) ||
        !Array.isArray(policy.available.links) ||
        !Array.isArray(policy.selected?.links) ||
        !Array.isArray(policy.selected.profiles) ||
        !policy.available.links.includes(link)
    )
        throw absent();
}

function changeRequest(
    change: unknown,
): asserts change is { revision: number; profile: unknown; policy: string } {
    if (
        !change ||
        typeof change !== 'object' ||
        Object.keys(change).length !== 3 ||
        !('revision' in change) ||
        !('profile' in change) ||
        !('policy' in change)
    )
        throw invalid();
}
function approvedChange(change: unknown, policy: Policy, scope: string) {
    changeRequest(change);
    if (change.revision !== policy.revision || change.policy !== policy.policy)
        throw new ConflictException('Reload the model profiles.');
    if (change.profile === null) return null;
    const profile = change.profile;
    if (!id(profile)) throw invalid();
    const available = policy.available.profiles.filter((p) => allowed(p, scope));
    if (!available.some((p) => p.profile === profile)) throw invalid();
    return profile;
}

function selectionFor(
    policy: Policy,
    link: string,
    scope: string,
    profile: string | null,
): Selection {
    const links = policy.selected.links.filter((value) => value !== link);
    // Disconnecting one app must leave its siblings' organization-wide model intact.
    if (profile === null && links.length) {
        return { links, profiles: [...policy.selected.profiles] };
    }
    const profiles = policy.selected.profiles.filter((p) => p.scope !== scope);
    if (profile !== null) {
        links.push(link);
        profiles.push({ scope, profile });
    }
    return { links, profiles };
}

/** Only an approved origin receives a service grant. A response can never choose another host. */
export class CompanySiClient {
    private readonly route: CompanyRoute;
    constructor(
        private readonly identity: CompanyIdentity,
        private readonly env: NodeJS.ProcessEnv = process.env,
        private readonly transport: typeof fetch = fetch,
    ) {
        this.route = routeFor(identity, env);
    }
    private key(name: string | undefined, admin = false) {
        if (
            !name ||
            !(
                admin
                    ? /^EVER_COMPANY_SI_ADMIN_[A-Z0-9_]+$/
                    : /^EVER_COMPANY_SI_INSTANCE_[A-Z0-9_]+$/
            ).test(name)
        )
            throw absent();
        const key = this.env[name];
        if (!key || key.length < 32) throw absent();
        return key;
    }
    private async call<T>(
        endpoint: string,
        key: string,
        signal: AbortSignal,
        body?: object,
        method = body ? 'POST' : 'GET',
        operation?: string,
    ): Promise<T> {
        try {
            const response = await this.transport(endpoint, {
                method,
                signal,
                redirect: 'error',
                credentials: 'omit',
                cache: 'no-store',
                headers: {
                    Authorization: 'Bearer ' + key,
                    'Content-Type': 'application/json',
                    ...(operation ? { 'Idempotency-Key': operation } : {}),
                },
                body: body && JSON.stringify(body),
            });
            await checkCatalogClock(response, endpoint, body);
            return await responseJson<T>(response);
        } catch (e) {
            if (e instanceof ConflictException || e instanceof CatalogClockSkew) throw e;
            throw unavailable();
        }
    }
    catalog(load: ReadCatalog) {
        const { feed, service } = this.route;
        if (!feed) throw absent();
        const organization = this.identity.everOrgId;
        const verify = catalogVerifier(
            this.env.EVER_COMPANY_SI_FEED_RECEIPTS_ENABLED,
            feed.receiptKey,
            organization,
        );
        return new CompanyCatalog(
            this.identity,
            feed,
            this.env,
            load,
            async (token, delivery) => {
                const result = await this.call<{ accepted: boolean }>(
                    service + (verify ? '/v1/ingest/confirmations' : '/v1/ingest/deliveries'),
                    token,
                    AbortSignal.timeout(10000),
                    verify ? { organization_id: organization, delivery } : delivery,
                );
                if (verify) return verify(delivery, result);
                if (result?.accepted !== true) throw unavailable();
            },
            verify ? service : undefined,
        );
    }
    private async authorize(signal: AbortSignal) {
        const { platform, link, service, instanceTokenEnv } = this.route;
        const instanceToken = this.key(instanceTokenEnv);
        const { memberId } = this.identity;
        if (!id(memberId) || !/^[\x21-\x7e]{32,4096}$/.test(instanceToken)) throw unavailable();
        let reply: unknown;
        if (this.env.EVER_COMPANY_SI_SDK_TOKENS_ENABLED === 'true') {
            reply = await sdkAppToken({
                platform,
                link,
                service,
                memberId,
                instanceToken,
                signal,
                transport: this.transport,
            });
        } else {
            try {
                const response = await this.transport(
                    platform + '/v1/instances/me/tenant-links/' + link + '/si-app-tokens',
                    {
                        method: 'POST',
                        signal,
                        redirect: 'error',
                        credentials: 'omit',
                        cache: 'no-store',
                        headers: {
                            Authorization: 'Bearer ' + instanceToken,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            person: { local: { member_id: memberId } },
                            scopes: ['si:ask'],
                        }),
                    },
                );
                if (response.status !== 200 || response.redirected) {
                    await response.body?.cancel();
                    throw unavailable();
                }
                reply = await boundedJson(response, 32768);
            } catch {
                throw unavailable();
            }
        }
        if (signal.aborted) throw unavailable();
        return appGrant(reply, service);
    }

    private receipts() {
        return new CompanyReplyReceipt(this.identity, this.key(this.route.instanceTokenEnv));
    }

    async validateReply(input: unknown, recheck: () => Promise<void>) {
        const receipts = this.receipts();
        const receipt = receipts.read(input);
        const signal = AbortSignal.timeout(8000);
        const grant = await this.authorize(signal);
        await recheck();
        const run = await this.call<Run>(grant.path + '/' + receipt.run, grant.bearer(), signal);
        if (run?.run !== receipt.run || run.status !== 'completed') throw unavailable();
        await recheck();
        grant.requireLive();
        return receipts.confirm(receipt, groundedResult(run));
    }

    async consult(input: unknown, recheck: () => Promise<void>, disconnect?: AbortSignal) {
        const text = questionText(input);
        const deadline = AbortSignal.timeout(35000);
        const signal = disconnect ? AbortSignal.any([deadline, disconnect]) : deadline;
        if (signal.aborted) throw unavailable();
        const grant = await this.authorize(signal);
        await recheck();
        if (signal.aborted) throw unavailable();
        // Once the start is in flight, finish reading its ID even if the caller leaves.
        // That ID is needed to stop the original run without submitting another question.
        const start = await this.call<{ run: string }>(
            grant.path,
            grant.bearer(),
            deadline,
            { input: text },
            'POST',
            randomUUID(),
        );
        if (!id(start?.run)) throw unavailable();
        const url = grant.path + '/' + start.run;
        const reply =
            this.env.EVER_COMPANY_SI_STREAMS_ENABLED === 'true'
                ? await this.follow(url, start.run, grant, signal, recheck)
                : await this.poll(url, start.run, grant, signal, recheck);
        return {
            handling: DISPLAY_ONLY_CONTEXT,
            ...reply,
            receipt: this.receipts().issue(start.run, reply),
        };
    }

    private async follow(
        url: string,
        runId: string,
        grant: AppGrant,
        signal: AbortSignal,
        recheck: () => Promise<void>,
    ) {
        let terminated = false;
        try {
            for (const resumed of [false, true]) {
                if (signal.aborted) throw unavailable();
                await recheck();
                if (signal.aborted) throw unavailable();
                if (resumed) {
                    grant = await this.authorize(signal);
                    await recheck();
                }
                // Derive the route from the pinned service and validated run id.
                const response = await this.transport(url + '/stream', {
                    method: 'GET',
                    signal,
                    redirect: 'error',
                    credentials: 'omit',
                    cache: 'no-store',
                    headers: {
                        Authorization: 'Bearer ' + grant.bearer(),
                        Accept: 'text/event-stream',
                        ...(resumed ? { 'Last-Event-ID': '1' } : {}),
                    },
                });
                const run = await readCompanyStream(response, runId, resumed, async () => {
                    await recheck();
                    grant.requireLive();
                });
                if (!run) continue;
                terminated = true;
                if (run.status !== 'completed') throw unavailable();
                await recheck();
                signal.throwIfAborted();
                grant.requireLive();
                return groundedResult(run);
            }
            throw unavailable();
        } catch {
            throw unavailable();
        } finally {
            if (!terminated && grant.live())
                await this.call(
                    url + '/stop',
                    grant.bearer(),
                    AbortSignal.timeout(3000),
                    {},
                    'POST',
                ).catch(() => undefined);
        }
    }

    private async poll(
        url: string,
        runId: string,
        grant: AppGrant,
        signal: AbortSignal,
        recheck: () => Promise<void>,
    ) {
        let terminated = false;
        try {
            for (let attempt = 0; attempt < 80; attempt++) {
                if (signal.aborted) throw unavailable();
                const run = await this.call<Run>(url, grant.bearer(), signal);
                if (run?.run !== runId) throw unavailable();
                if (run.status === 'running') {
                    await delay(350, undefined, { signal }).catch(() => {
                        throw unavailable();
                    });
                    continue;
                }
                terminated = true;
                if (run.status !== 'completed') throw unavailable();
                await recheck();
                if (signal.aborted) throw unavailable();
                grant.requireLive();
                return groundedResult(run);
            }
            throw unavailable();
        } finally {
            if (!terminated && grant.live())
                await this.call(
                    url + '/stop',
                    grant.bearer(),
                    AbortSignal.timeout(3000),
                    {},
                    'POST',
                ).catch(() => undefined);
        }
    }

    /** Preserve unrelated links and Work selections. Platform performs the final compare-and-swap. */
    async configure(recheck: () => Promise<void>, change?: unknown) {
        const { platform, link, everOrgId, adminTokenEnv } = this.route;
        const scope = 'company:' + everOrgId;
        const url = platform + '/v1/inference/organizations/' + everOrgId;
        const key = this.key(adminTokenEnv, true);
        const signal = AbortSignal.timeout(10000);
        let policy = await this.call<Policy>(url, key, signal);
        assertPolicy(policy, link);
        if (change !== undefined) {
            const profile = approvedChange(change, policy, scope);
            const selected = selectionFor(policy, link, scope, profile);
            await recheck();
            policy = await this.call<Policy>(
                url,
                key,
                signal,
                { revision: policy.revision, policy: policy.policy, selected },
                'PUT',
            );
        }
        await recheck();
        assertPolicy(policy, link);
        return {
            ...(this.route.feed ? { catalog: true } : {}),
            revision: policy.revision,
            policy: policy.policy,
            profiles: policy.available.profiles
                .filter((p) => allowed(p, scope))
                .map((p) => p.profile),
            profile: policy.selected.links.includes(link)
                ? (policy.selected.profiles.find((p) => allowed(p, scope))?.profile ?? null)
                : null,
        };
    }
}
