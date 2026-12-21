/**
 * What a temporary (anonymous) account must sign up for first. Everything no row names stays open
 * to it. Enforced by `AccountRequiredGuard` with `403 ACCOUNT_REQUIRED` and the row's `action`.
 *
 * The rows name what puts something in front of other people, spends money, or keeps running
 * without the person: turning any of it off, leaving, deleting and reading are never listed.
 *
 * `path` is matched against the request path Express routes (no query string, trailing slash
 * removed), so it is anchored and case-insensitive, as Express routing is. `when` narrows a row to
 * the requests that switch something on, where one route does both.
 * `demo-restrictions.routes.spec.ts` checks every row against the routes the API registers.
 */
export const ACCOUNT_REQUIRED_ACTIONS = [
    'publish',
    'share',
    'payment',
    'domain',
    'apiKey',
    'schedule',
] as const;

export type AccountRequiredAction = (typeof ACCOUNT_REQUIRED_ACTIONS)[number];

export interface AccountRequiredRequest {
    readonly body?: unknown;
}

export interface AccountRequiredRoute {
    readonly method: 'POST' | 'PUT' | 'PATCH';
    readonly path: RegExp;
    readonly action: AccountRequiredAction;
    readonly when?: (request: AccountRequiredRequest) => boolean;
}

function bodyOf(request: AccountRequiredRequest): Record<string, unknown> {
    const body = request.body;
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

function isFilledText(value: unknown): boolean {
    return typeof value === 'string' && value.trim() !== '';
}

/** `UpdateWorkScheduleDto`: only an explicit `enable: false` is not a schedule switched on. */
function keepsWorkScheduleOn(request: AccountRequiredRequest): boolean {
    return bodyOf(request).enable !== false;
}

/** `enabled: false` (auto-recharge, pay as you go, idea suggestions) turns something off. */
function isNotTurningOff(request: AccountRequiredRequest): boolean {
    return bodyOf(request).enabled !== false;
}

/** `UpdateSubscriptionPlanDto`: going back to the free plan takes no payment. */
function choosesPaidPlan(request: AccountRequiredRequest): boolean {
    return bodyOf(request).planCode !== 'free';
}

/** `scheduledAt` on a Task: a date runs it later, `null` clears the schedule. */
function schedulesTask(request: AccountRequiredRequest): boolean {
    return isFilledText(bodyOf(request).scheduledAt);
}

/** `type` / `schedule` on a Mission: a one-shot Mission runs when the person asks. */
function schedulesMission(request: AccountRequiredRequest): boolean {
    const { type, schedule } = bodyOf(request);
    return type === 'scheduled' || isFilledText(schedule);
}

/** `heartbeatCadence` on an Agent: `manual` and `null` both mean "only when asked". */
function setsAgentHeartbeat(request: AccountRequiredRequest): boolean {
    const { heartbeatCadence } = bodyOf(request);
    return isFilledText(heartbeatCadence) && heartbeatCadence !== 'manual';
}

/** Work Agent preferences that let it work on its own (`UpdateWorkAgentPreferencesDto`). */
function letsWorkAgentRunAlone(request: AccountRequiredRequest): boolean {
    const { dailySuggestionsEnabled, autoGenerateCadence } = bodyOf(request);
    return dailySuggestionsEnabled === true || isFilledText(autoGenerateCadence);
}

/**
 * A shared-view change (`UpdateSharedViewDto`) that shows something to other people. Pausing it,
 * hiding sections, emptying the knowledge classes and closing it to crawlers stay open.
 */
function publishesSharedView(request: AccountRequiredRequest): boolean {
    const { status, sections, knowledgeClasses, searchIndexable } = bodyOf(request);
    const showsSection =
        !!sections &&
        typeof sections === 'object' &&
        Object.values(sections).some((shown) => shown !== false);
    const showsKnowledge = Array.isArray(knowledgeClasses) && knowledgeClasses.length > 0;
    const startsSharing = status !== undefined && status !== 'paused';
    return startsSharing || showsSection || showsKnowledge || searchIndexable === true;
}

// prettier-ignore
export const ACCOUNT_REQUIRED_ROUTES: ReadonlyArray<AccountRequiredRoute> = [
    // Publishing a site or an app.
    { method: 'POST', path: /^\/api\/deploy\/works\/[^/]+(\/rollback)?$/i, action: 'publish' },
    { method: 'POST', path: /^\/api\/deploy\/batch$/i, action: 'publish' },
    { method: 'POST', path: /^\/api\/works\/[^/]+\/deploy$/i, action: 'publish' },

    // Inviting people and sharing a workspace.
    { method: 'POST', path: /^\/api\/works\/[^/]+\/(invitations|members)$/i, action: 'share' },
    { method: 'POST', path: /^\/api\/organizations\/[^/]+\/invitations$/i, action: 'share' },
    { method: 'POST', path: /^\/api\/organizations\/[^/]+\/shared-view(\/regenerate)?$/i, action: 'share' },
    { method: 'PATCH', path: /^\/api\/organizations\/[^/]+\/shared-view$/i, action: 'share', when: publishesSharedView },

    // Payments. The customer portal stays open: it is where a payment is cancelled.
    { method: 'POST', path: /^\/api\/credits\/checkout$/i, action: 'payment' },
    { method: 'POST', path: /^\/api\/billing\/checkout\/plan$/i, action: 'payment' },
    { method: 'POST', path: /^\/api\/billing\/payment-methods\/setup-session$/i, action: 'payment' },
    { method: 'POST', path: /^\/api\/billing\/subscription\/resume$/i, action: 'payment' },
    { method: 'POST', path: /^\/api\/billing\/seats$/i, action: 'payment' },
    { method: 'PUT', path: /^\/api\/billing\/(auto-recharge|payg)$/i, action: 'payment', when: isNotTurningOff },
    { method: 'POST', path: /^\/api\/subscriptions\/plan$/i, action: 'payment', when: choosesPaidPlan },

    // Domains and keys.
    { method: 'POST', path: /^\/api\/deploy\/works\/[^/]+\/domains$/i, action: 'domain' },
    { method: 'POST', path: /^\/api\/auth\/api-keys(\/integration)?$/i, action: 'apiKey' },
    { method: 'POST', path: /^\/api\/auth\/api-keys\/[^/]+\/rotate$/i, action: 'apiKey' },

    // Schedules, and anything that keeps running on its own.
    { method: 'PUT', path: /^\/api\/works\/[^/]+\/schedule$/i, action: 'schedule', when: keepsWorkScheduleOn },
    { method: 'POST', path: /^\/api\/tasks\/[^/]+\/(schedule|recurring)$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/tasks$/i, action: 'schedule', when: schedulesTask },
    { method: 'PATCH', path: /^\/api\/tasks\/[^/]+$/i, action: 'schedule', when: schedulesTask },
    { method: 'POST', path: /^\/api\/me\/missions$/i, action: 'schedule', when: schedulesMission },
    { method: 'PATCH', path: /^\/api\/me\/missions\/[^/]+$/i, action: 'schedule', when: schedulesMission },
    { method: 'POST', path: /^\/api\/agents$/i, action: 'schedule', when: setsAgentHeartbeat },
    { method: 'PATCH', path: /^\/api\/agents\/[^/]+$/i, action: 'schedule', when: setsAgentHeartbeat },
    { method: 'POST', path: /^\/api\/agents\/[^/]+\/heartbeat\/resume$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/schedules\/[^/]+\/resume$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/fleet\/schedules$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/fleet\/schedules\/[^/]+\/resume$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/inbound-triggers$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/inbound-triggers\/presets\/[^/]+$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/inbound-triggers\/[^/]+\/resume$/i, action: 'schedule' },
    { method: 'POST', path: /^\/api\/plugins\/composio\/triggers$/i, action: 'schedule' },
    { method: 'PUT', path: /^\/api\/me\/work-agent\/preferences$/i, action: 'schedule', when: letsWorkAgentRunAlone },
];
