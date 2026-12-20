import { EVER_WORKS_DOCS_URL, EVER_WORKS_WEBSITE_URL, isEverHostedDeployment } from './about-info';

/**
 * Public addresses whose page in this app is for signed-in people only (or does not exist),
 * and the public page that answers the same question.
 */
const PUBLIC_PAGE_BY_PATH: ReadonlyMap<string, string> = new Map([
    ['/about', `${EVER_WORKS_WEBSITE_URL}/about-us`],
    ['/contact', `${EVER_WORKS_WEBSITE_URL}/contact-us`],
    ['/help', EVER_WORKS_DOCS_URL],
]);

/**
 * Where a signed-out visitor of Ever's own hosted app goes from `pathname`, or `null` to leave
 * the request alone. Always `null` on a self-hosted installation: it never sends anyone to an
 * Ever host (`buildLearnMoreLinks` in `about-info.ts` keeps the same rule).
 */
export function signedOutPageHref(pathname: string, webUrl: string): string | null {
    if (!isEverHostedDeployment(webUrl)) return null;
    const path = pathname.replace(/\/+$/, '');
    return PUBLIC_PAGE_BY_PATH.get(path) ?? null;
}
