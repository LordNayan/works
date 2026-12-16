import {
    WORK_SI_MODEL,
    type WorkSiTrainingProgress,
    type WorkSiTrainingView,
} from '@ever-works/contracts';
import { matchesOwner, siteAssignments, type Settings, type WorkScope } from './bindings';

const stages = {
    reserved: 'preparing',
    fetching: 'preparing',
    ready: 'preparing',
    running: 'running',
    quarantined: 'review',
    registered: 'registered',
    cancelled: 'cancelled',
    overrun: 'stopped',
    failed: 'stopped',
    uncertain: 'review',
    lost_before_execution: 'stopped',
    expired: 'expired',
} as const;

type Query = { workId: string; consentRef: string; policyEpoch: number };
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const amount = (n: unknown): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

function matchesJob(r: Record<string, unknown>, query: Query) {
    return (
        r.schema === 1 &&
        r.model === WORK_SI_MODEL &&
        r.workId === query.workId &&
        r.consentRef === query.consentRef &&
        r.policyEpoch === query.policyEpoch
    );
}
function isProvider(provider: unknown): provider is WorkSiTrainingProgress['provider'] {
    return (
        provider === 'local' ||
        provider === 'customer' ||
        provider === 'runpod' ||
        provider === 'tinker'
    );
}
function isReservation(n: unknown): n is number {
    return amount(n) && n >= 1 && n <= 1e9;
}
function validLifecycle(r: Record<string, unknown>) {
    return (
        typeof r.settled === 'boolean' &&
        Object.keys(r).length === (r.settled ? 13 : 11) &&
        (r.status !== 'registered' || (r.settled && r.wiped === true))
    );
}
function isAttempt(n: unknown): n is 1 | 2 {
    return n === 1 || n === 2;
}
function isStage(value: unknown): value is keyof typeof stages {
    return typeof value === 'string' && Object.hasOwn(stages, value);
}
function jobRecord(raw: unknown, query: Query): raw is Record<string, unknown> {
    return (
        !!raw &&
        typeof raw === 'object' &&
        !Array.isArray(raw) &&
        matchesJob(raw as Record<string, unknown>, query)
    );
}
function projection(raw: unknown, query: Query): WorkSiTrainingProgress | null {
    if (!jobRecord(raw, query)) return null;
    const r = raw;
    const { provider, attempt, status, reservedUnits, wiped, settled } = r;
    if (
        !isProvider(provider) ||
        !isAttempt(attempt) ||
        !isStage(status) ||
        !isReservation(reservedUnits) ||
        typeof wiped !== 'boolean' ||
        !validLifecycle(r)
    )
        return null;
    const progress: WorkSiTrainingProgress = {
        provider,
        stage: stages[status],
        attempt,
        reservedUnits,
        wiped,
    };
    return settled ? withUsage(progress, r) : progress;
}

function withUsage(progress: WorkSiTrainingProgress, r: Record<string, unknown>) {
    if (!amount(r.computeUnits) || !amount(r.microUsd)) return null;
    return { ...progress, usage: { units: r.computeUnits, microUsd: r.microUsd } };
}

function statusTarget(rows: Record<string, unknown>[], entry: Record<string, unknown>) {
    const { operationId, tokenEnv } = entry;
    if (
        typeof operationId !== 'string' ||
        !identifier.test(operationId) ||
        typeof tokenEnv !== 'string' ||
        !/^WORK_SI_STATUS_TOKEN_[A-Z0-9_]+$/.test(tokenEnv) ||
        rows.filter((row) => row.tokenEnv === tokenEnv || row.operationId === operationId)
            .length !== 1
    )
        return;
    return { operationId, tokenEnv };
}

function uniqueStatusToken(env: Settings, tokenEnv: string) {
    const token = env[tokenEnv];
    if (
        !token ||
        !/^[a-zA-Z0-9_-]{32,256}$/.test(token) ||
        Object.keys(env).some(
            (k) => k !== tokenEnv && /^(?:WORK_SI_|EVER_COMPANY_SI_)/.test(k) && env[k] === token,
        )
    )
        return;
    return token;
}

function route(work: WorkScope, view: WorkSiTrainingView, env: Settings) {
    const rows = siteAssignments(env.WORK_SI_TRAINING_STATUS_BINDINGS);
    const matches = rows.filter((row) => row.workId === work.id);
    const entry = matches[0];
    if (
        matches.length !== 1 ||
        !entry ||
        !matchesOwner(entry, work) ||
        entry.consentRef !== view.approval?.consentRef ||
        entry.releaseId !== view.releaseId ||
        entry.policyEpoch !== view.policyEpoch
    )
        return;
    const target = statusTarget(rows, entry);
    if (!target) return;
    const { operationId, tokenEnv } = target;
    return statusRoute(env, operationId, tokenEnv);
}
function statusRoute(env: Settings, operationId: string, tokenEnv: string) {
    const token = uniqueStatusToken(env, tokenEnv);
    if (!token) return;
    const origin = env.WORK_SI_TRAINING_STATUS_ORIGIN;
    if (!origin) return;
    const url = new URL(origin);
    if (
        origin !== url.origin ||
        (url.protocol !== 'https:' &&
            !(env.NODE_ENV === 'test' && url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    )
        return;
    return { token, url: origin + '/v1/tuning/jobs/' + operationId + '/summary' };
}

async function body(response: Response) {
    if (
        !response.ok ||
        !response.body ||
        response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json'
    ) {
        await response.body?.cancel();
        return null;
    }
    const reader = response.body.getReader();
    const parts: Buffer[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4096) {
            await reader.cancel();
            return null;
        }
        parts.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
}

/** Server-only. The status key cannot read training material, submit a job or register a model. */
function stillAuthorized(
    target: NonNullable<ReturnType<typeof route>>,
    work: WorkScope,
    view: WorkSiTrainingView,
    env: Settings,
) {
    if (!view.approval) return false;
    const current = route(work, view, env);
    if (
        !current ||
        current.url !== target.url ||
        current.token !== target.token ||
        env.WORK_SI_TRAINING_STATUS_ENABLED !== 'true' ||
        view.approval.expiresAt <= Math.floor(Date.now() / 1000)
    )
        return false;
    return true;
}

export async function trainingProgress(
    work: WorkScope,
    view: WorkSiTrainingView,
    env: Settings = process.env,
    send: typeof fetch = globalThis.fetch,
): Promise<WorkSiTrainingProgress | null | undefined> {
    if (env.WORK_SI_TRAINING_STATUS_ENABLED !== 'true' || !view.approval) return;
    try {
        const target = route(work, view, env);
        if (!target || view.approval.expiresAt <= Math.floor(Date.now() / 1000)) return null;
        const query = {
            workId: work.id,
            consentRef: view.approval.consentRef,
            policyEpoch: view.policyEpoch,
        };
        const response = await send(target.url, {
            method: 'POST',
            redirect: 'error',
            credentials: 'omit',
            cache: 'no-store',
            signal: AbortSignal.timeout(3000),
            headers: {
                Authorization: 'Bearer ' + target.token,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(query),
        });
        const progress = projection(await body(response), query);
        if (!stillAuthorized(target, work, view, env)) return null;
        return progress;
    } catch {
        // Viewing or withdrawing an approval must still work when monitoring is unavailable.
        return null;
    }
}
