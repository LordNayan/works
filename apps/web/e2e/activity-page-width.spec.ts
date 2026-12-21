import { test, expect } from '@playwright/test';

/**
 * The Activity page fits a phone. The dashboard scrolls inside `#main-content`,
 * so the document never shows the overflow: measure that container. On a wide
 * screen the search field keeps its width.
 */

test.describe('Activity page width', () => {
    test('nothing reaches past a 375 px screen', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto('/en/activity', { waitUntil: 'load' });
        const search = page.locator('#main-content input[type="text"]').first();
        await search.waitFor({ state: 'attached', timeout: 60_000 });
        const sizes = await page.evaluate(() => {
            const main = document.querySelector('#main-content');
            return {
                pageWidth: main?.scrollWidth ?? Number.NaN,
                screenWidth: main?.clientWidth ?? Number.NaN,
            };
        });
        expect(sizes.pageWidth).toBeLessThanOrEqual(sizes.screenWidth);
    });

    test('the search field keeps its width at 1440 px', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto('/en/activity', { waitUntil: 'load' });
        const field = page.locator('#main-content input[type="text"]').first().locator('xpath=..');
        await field.waitFor({ timeout: 60_000 });
        const box = await field.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(450);
    });
});
