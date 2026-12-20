import { test, expect, type Page } from '@playwright/test';

/**
 * The new-Work page fits a phone. The dashboard scrolls inside
 * `#main-content`, so the document itself never shows the overflow: measure
 * that container. On a wide screen the form keeps its column beside the
 * provider panel.
 */

async function openNewWorkPage(page: Page, width: number, height: number): Promise<void> {
    await page.setViewportSize({ width, height });
    await page.goto('/en/works/new?mode=ai', { waitUntil: 'domcontentloaded' });
    await page.locator('[name="prompt"]').waitFor({ timeout: 60_000 });
}

test.describe('New-Work page width', () => {
    test('nothing reaches past a 375 px screen', async ({ page }) => {
        await openNewWorkPage(page, 375, 812);
        const main = await page.evaluate(() => {
            const container = document.getElementById('main-content')!;
            return { scrollWidth: container.scrollWidth, clientWidth: container.clientWidth };
        });
        expect(main.scrollWidth, 'the page scrolls sideways').toBeLessThanOrEqual(main.clientWidth);
    });

    test('the form keeps its column beside the provider panel at 1440 px', async ({ page }) => {
        await openNewWorkPage(page, 1440, 900);
        const form = await page.locator('[name="prompt"]').evaluate((prompt) => {
            const panel = document.querySelector('#main-content aside')!;
            const row = [...panel.parentElement!.children];
            const column = row.find((child) => child.contains(prompt))!;
            return {
                columnWidth: column.getBoundingClientRect().width,
                columnRight: column.getBoundingClientRect().right,
                panelLeft: panel.getBoundingClientRect().left,
            };
        });
        expect(form.columnWidth).toBeGreaterThanOrEqual(384);
        expect(form.panelLeft).toBeGreaterThan(form.columnRight);
    });
});
