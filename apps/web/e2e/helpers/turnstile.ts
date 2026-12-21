import type { Page } from '@playwright/test';

/**
 * Cloudflare Turnstile, the captcha widget the onboarding wizard loads from
 * challenges.cloudflare.com (`apps/web/src/components/onboarding/use-turnstile.ts`).
 *
 * Whether that script loads decides what the home-page quick start does: once
 * the widget is ready the quick start starts the generation by itself (#3546);
 * where it never loads, "Generate now" stays and waits for a press. A runner
 * with internet access loads the real script, one without does not, so a spec
 * that depends on either behaviour picks it with one of these helpers instead
 * of inheriting it from the network. Call before the page navigates.
 *
 * Only `ever.works` addresses have this captcha. A self-hosted one loads no
 * script and never waits, so a spec about the captcha opens the stack under
 * test as `everHost`.
 */

const EVER_TEST_HOST = 'app-e2e.ever.works';
const stack = new URL(process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000');
const isEverStack = stack.hostname === 'ever.works' || stack.hostname.endsWith('.ever.works');

/**
 * `test.use(everHost)`: the stack under test, reached under an `ever.works`
 * name that only this browser resolves. A deployment that already has one is
 * used as it is.
 *
 * Every `*.ever.works` name resolves in public DNS, so the browser is pinned to
 * a locally launched Chromium: only its resolver switch keeps the name on this
 * machine.
 */
export const everHost = isEverStack
    ? { baseURL: stack.origin }
    : {
          baseURL: `${stack.protocol}//${EVER_TEST_HOST}${stack.port ? `:${stack.port}` : ''}`,
          browserName: 'chromium' as const,
          connectOptions: undefined,
          launchOptions: {
              args: [`--host-resolver-rules=MAP ${EVER_TEST_HOST} ${stack.hostname}`],
          },
      };

/** The address of the stack when it is a self-hosted one, `null` on `ever.works`. */
export const selfHostedOrigin = isEverStack ? null : stack.origin;

/** No Turnstile: the script request fails, so the widget is never ready. */
export async function blockTurnstile(page: Page): Promise<void> {
    await page.route(/^https:\/\/challenges\.cloudflare\.com\//, (route) => route.abort());
}

/**
 * A ready Turnstile that answers every `execute()` with a fake token at once,
 * with no network and no challenge. Servers without `CAPTCHA_PROVIDER` (the e2e
 * stack) ignore the token. `use-turnstile.ts` does not load the real script
 * while `window.turnstile` exists; pair it with `blockTurnstile` anyway, so a
 * real script can never replace the stub.
 */
export async function installTurnstileStub(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const callbacks = new Map<string, (token: string) => void>();
        (window as unknown as { turnstile: unknown }).turnstile = {
            render: (
                _container: HTMLElement | string,
                options: { callback?: (token: string) => void },
            ) => {
                const id = `stub-${Math.random().toString(36).slice(2, 10)}`;
                if (options.callback) callbacks.set(id, options.callback);
                return id;
            },
            execute: (id: string) => callbacks.get(id)?.('stub-turnstile-token'),
            reset: () => {},
            remove: (id: string) => callbacks.delete(id),
            getResponse: () => 'stub-turnstile-token',
        };
    });
}
