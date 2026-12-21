import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * The shared page header on a phone. The Works page puts three counters beside
 * its title: they used to squeeze the title to nothing and push the page past
 * the screen edge. They now move under the title. On a wide screen they stay
 * beside it.
 */

async function openWorks(page: Page, width: number, height: number): Promise<Locator> {
    await page.setViewportSize({ width, height });
    await page.goto('/en/works', { waitUntil: 'load' });
    const title = page
        .locator('#main-content')
        .getByRole('heading', { level: 1, name: 'Works', exact: true });
    // Attached, not visible: a title squeezed to no width never counts as visible.
    await title.waitFor({ state: 'attached', timeout: 60_000 });
    return title;
}

test.describe('Page header on the Works page', () => {
    test('keeps the title readable and nothing past a 375 px screen', async ({ page }) => {
        const title = await openWorks(page, 375, 812);
        const sizes = await title.evaluate((heading) => {
            const main = document.querySelector('#main-content');
            return {
                titleWidth: heading.clientWidth,
                titleTextWidth: heading.scrollWidth,
                pageWidth: main?.scrollWidth ?? Number.NaN,
                screenWidth: main?.clientWidth ?? Number.NaN,
            };
        });
        expect(sizes.titleWidth, 'the title has no room').toBeGreaterThan(0);
        expect(sizes.titleTextWidth, 'the title is cut').toBeLessThanOrEqual(sizes.titleWidth);
        expect(sizes.pageWidth, 'the page reaches past the screen').toBeLessThanOrEqual(
            sizes.screenWidth,
        );
    });

    test('keeps the counters beside the title at 1440 px', async ({ page }) => {
        const title = await openWorks(page, 1440, 900);
        const layout = await title.evaluate((heading) => {
            const titleColumn = heading.parentElement?.parentElement;
            const counters = titleColumn?.nextElementSibling;
            const titleBox = titleColumn?.getBoundingClientRect();
            const countersBox = counters?.getBoundingClientRect();
            return {
                titleRight: titleBox?.right ?? Number.NaN,
                titleTop: titleBox?.top ?? Number.NaN,
                countersLeft: countersBox?.left ?? Number.NaN,
                countersTop: countersBox?.top ?? Number.NaN,
            };
        });
        expect(layout.countersLeft).toBeGreaterThan(layout.titleRight);
        expect(layout.countersTop).toBe(layout.titleTop);
    });
});
