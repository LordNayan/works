import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * On a phone the dashboard opens with its side menu closed and no backdrop over
 * the page, not even for a moment while the page loads. The menu button opens
 * it and a tap on the backdrop closes it. From the `lg` breakpoint the menu
 * still stands beside the page as it opens; closed below `xl`, it leaves the
 * whole page on screen.
 */

const BACKDROP = 'div.fixed.inset-0.z-40.lg\\:hidden';

async function openDashboard(page: Page, width: number, height: number): Promise<Locator> {
    await page.setViewportSize({ width, height });
    await page.addInitScript((selector) => {
        const record = window as unknown as { backdropSeen?: boolean };
        new MutationObserver(() => {
            if (document.querySelector(selector)) {
                record.backdropSeen = true;
            }
        }).observe(document, { childList: true, subtree: true });
    }, BACKDROP);
    await page.goto('/en/works', { waitUntil: 'load' });
    const sidebar = page.locator('aside', { has: page.locator('nav') }).first();
    await sidebar.waitFor({ state: 'attached' });
    return sidebar;
}

/** Whether any part of the side menu is on screen, once its slide has ended. */
async function isOnScreen(sidebar: Locator): Promise<boolean> {
    const box = await sidebar.boundingBox();
    if (!box) {
        return false;
    }
    return box.x + box.width > 0;
}

/** Where an element starts, in whole pixels from the left edge of the screen. */
async function leftEdge(locator: Locator): Promise<number> {
    const box = await locator.boundingBox();
    if (!box) {
        return Number.NaN;
    }
    return Math.round(box.x);
}

const menuButton = (page: Page) => page.getByRole('button', { name: 'Open sidebar', exact: true });

test.describe('Dashboard side menu', () => {
    test('starts closed on a 375 px screen, opens from the menu button, closes from the backdrop', async ({
        page,
    }) => {
        const sidebar = await openDashboard(page, 375, 812);
        await expect(menuButton(page)).toBeVisible();
        await expect.poll(() => isOnScreen(sidebar)).toBe(false);
        const backdropSeen = await page.evaluate(
            () => (window as unknown as { backdropSeen?: boolean }).backdropSeen,
        );
        expect(backdropSeen, 'the backdrop showed while the page loaded').toBeFalsy();

        await menuButton(page).click();
        await expect.poll(() => isOnScreen(sidebar)).toBe(true);
        const backdrop = page.locator(BACKDROP);
        await expect(backdrop).toBeVisible();

        await backdrop.click({ position: { x: 360, y: 400 } });
        await expect(backdrop).toHaveCount(0);
        await expect.poll(() => isOnScreen(sidebar)).toBe(false);
    });

    test('closes from its X between lg and xl without pulling the page off screen, then opens again', async ({
        page,
        context,
        baseURL,
    }) => {
        await context.addCookies([
            { name: 'sidebar-collapsed', value: '0', url: baseURL ?? 'http://localhost:3000' },
        ]);
        const sidebar = await openDashboard(page, 1100, 800);
        await expect.poll(() => isOnScreen(sidebar)).toBe(true);

        await sidebar.getByRole('button', { name: 'Close sidebar', exact: true }).click();
        await expect.poll(() => isOnScreen(sidebar)).toBe(false);
        await expect.poll(() => leftEdge(page.locator('#main-content'))).toBe(0);
        await expect.poll(() => leftEdge(menuButton(page))).toBeGreaterThanOrEqual(0);

        await menuButton(page).click();
        await expect.poll(() => isOnScreen(sidebar)).toBe(true);
        await expect(menuButton(page)).toBeHidden();
    });

    for (const [width, height] of [
        [1440, 900],
        [1100, 800],
    ]) {
        test(`stands beside the page at ${width} px`, async ({ page }) => {
            const sidebar = await openDashboard(page, width, height);
            await expect.poll(() => isOnScreen(sidebar)).toBe(true);
            await expect(menuButton(page)).toBeHidden();
            await expect(page.locator(BACKDROP)).toBeHidden();
        });
    }
});
