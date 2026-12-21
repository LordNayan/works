import { accountRequiredKeyFromText, type AccountRequiredAction } from './account-required';

/** Fired on `window` with `detail: AccountRequiredAction` when a browser fetch was refused. */
export const ACCOUNT_REQUIRED_EVENT = 'ever-works:account-required';

/**
 * Announces a refused browser fetch, which `AccountRequiredToaster` turns into a toast. It reads
 * a clone, never the caller's response, and ignores any other response.
 */
export function reportAccountRequiredResponse(response: Response): void {
    if (typeof window === 'undefined' || response.status !== 403) return;
    void response
        .clone()
        .text()
        .then((text) => {
            const action = accountRequiredKeyFromText(text);
            if (!action) return;
            window.dispatchEvent(
                new CustomEvent<AccountRequiredAction>(ACCOUNT_REQUIRED_EVENT, { detail: action }),
            );
        })
        .catch(() => undefined);
}
