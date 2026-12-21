import { test, expect, type Page } from '@playwright/test';
import { registerUserViaAPI } from './helpers/api';
import { loginViaUI } from './helpers/auth';
import { selfHostedOrigin } from './helpers/turnstile';

/**
 * A self-hosted installation asks neither Cloudflare for ever.works's captcha nor a public CDN for
 * the animation player: both worked only because the visitor's browser could reach them.
 */

const THIRD_PARTIES = /^https:\/\/(challenges\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com)\//;

/** Records, and refuses, what the page asks of them. */
async function refuseThirdParties(page: Page): Promise<string[]> {
    const asked: string[] = [];
    await page.route(THIRD_PARTIES, (route) => {
        asked.push(route.request().url());
        return route.abort();
    });
    return asked;
}

test.use({ storageState: { cookies: [], origins: [] } });
test.skip(selfHostedOrigin === null, 'ever.works itself keeps its captcha and its CDN.');

test('the sign-in page plays its animation with the player this installation serves', async ({
    page,
}) => {
    const asked = await refuseThirdParties(page);
    const player = page.waitForResponse(/\/dotlottie-player\.wasm$/);

    await page.goto('/login');

    expect((await player).status()).toBe(200);
    await expect(page.locator('canvas').first()).toBeAttached();
    expect(asked).toEqual([]);
});

test('a prompt brought to onboarding starts by itself without a captcha', async ({
    page,
    request,
}) => {
    test.setTimeout(240_000);
    const asked = await refuseThirdParties(page);
    const user = await registerUserViaAPI(request, {});
    await loginViaUI(page, { email: user.email, password: user.password });

    await page.goto('/onboarding#prompt=Directory%20of%20repair%20cafes&type=directory-website');

    await expect(page.getByRole('log', { name: 'Generation log' })).toBeVisible({
        timeout: 45_000,
    });
    await expect(page.getByTestId('onboarding-generate-now')).toHaveCount(0);
    expect(asked).toEqual([]);
});
