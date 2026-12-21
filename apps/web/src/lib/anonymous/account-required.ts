/** The API's code for "a temporary account must sign up first" (`AccountRequiredGuard`). */
export const ACCOUNT_REQUIRED_CODE = 'ACCOUNT_REQUIRED';

/** What the API asks an account for; each is an `anonymousAccount.required.*` message. */
export const ACCOUNT_REQUIRED_ACTIONS = [
    'publish',
    'share',
    'payment',
    'domain',
    'apiKey',
    'schedule',
] as const;

export type AccountRequiredAction = (typeof ACCOUNT_REQUIRED_ACTIONS)[number];

/** The `anonymousAccount.required.*` key of an API error, or null for any other error. */
export function accountRequiredKey(code: unknown, action: unknown): AccountRequiredAction | null {
    if (code !== ACCOUNT_REQUIRED_CODE) return null;
    return ACCOUNT_REQUIRED_ACTIONS.find((known) => known === action) ?? null;
}

/** The key of a JSON error body (`{ code, action }`), or null. */
export function accountRequiredKeyFromText(text: string): AccountRequiredAction | null {
    try {
        const body = JSON.parse(text) as { code?: unknown; action?: unknown } | null;
        return accountRequiredKey(body?.code, body?.action);
    } catch {
        return null;
    }
}

/**
 * The message an API error already carries for this refusal, or null for any other error.
 * `serverFetch` puts the translated text on the error it throws, so a server action that
 * otherwise answers a generic message can keep this one.
 */
export function accountRequiredMessageOf(error: unknown): string | null {
    if (!(error instanceof Error)) return null;
    const { code } = error as { code?: unknown };
    return code === ACCOUNT_REQUIRED_CODE ? error.message : null;
}
