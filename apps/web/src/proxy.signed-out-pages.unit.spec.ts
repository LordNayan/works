import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

/**
 * `/about`, `/contact` and `/help` are listed as public, but the app has no page a signed-out
 * visitor can open there: the first and the last sit behind the dashboard's session check and the
 * second does not exist. On Ever's own hosted app the visitor gets the public page instead.
 */

const { getAuthFromRequestMock } = vi.hoisted(() => ({ getAuthFromRequestMock: vi.fn() }));

vi.mock('next-intl/middleware', () => ({ default: () => async () => NextResponse.next() }));
vi.mock('./lib/auth', () => ({ getAuthFromRequest: getAuthFromRequestMock }));

const HOSTED = 'https://app.ever.works';
const SELF_HOSTED = 'https://works.example.com';

const PUBLIC_PAGES = [
    ['/about', 'https://ever.works/about-us'],
    ['/contact', 'https://ever.works/contact-us'],
    ['/help', 'https://docs.ever.works/'],
] as const;

async function visit(webUrl: string, path: string, init?: { method: string }) {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_WEB_URL', webUrl);
    vi.stubEnv('WEB_URL', webUrl);
    const { default: proxy } = await import('./proxy');
    return proxy(new NextRequest(`${webUrl}${path}`, init));
}

describe('proxy: public addresses with no signed-out page in the app', () => {
    beforeEach(() => {
        getAuthFromRequestMock.mockResolvedValue({ isAuthenticated: false, isExpired: false });
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetAllMocks();
    });

    it.each(PUBLIC_PAGES)('sends a signed-out visitor of %s to %s', async (path, publicPage) => {
        const response = await visit(HOSTED, path);

        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe(publicPage);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('x-frame-options')).toBe('DENY');
    });

    it('treats an expired session as signed out', async () => {
        getAuthFromRequestMock.mockResolvedValue({ isAuthenticated: true, isExpired: true });

        const response = await visit(HOSTED, '/help');

        expect(response.headers.get('location')).toBe('https://docs.ever.works/');
    });

    it.each(PUBLIC_PAGES)('leaves %s as it is for a signed-in person', async (path) => {
        getAuthFromRequestMock.mockResolvedValue({ isAuthenticated: true, isExpired: false });

        const response = await visit(HOSTED, path);

        expect(response.status).toBe(200);
        expect(response.headers.get('location')).toBeNull();
    });

    it.each(PUBLIC_PAGES)('never sends a visitor of a self-hosted %s to Ever', async (path) => {
        const response = await visit(SELF_HOSTED, path);

        expect(response.status).toBe(200);
        expect(response.headers.get('location')).toBeNull();
    });

    it('keeps one article of the manual behind sign-in', async () => {
        const response = await visit(HOSTED, '/help/tasks');

        expect(response.headers.get('location')).toBe(`${HOSTED}/login`);
    });

    it('redirects page reads only', async () => {
        const response = await visit(HOSTED, '/help', { method: 'POST' });

        expect(response.headers.get('location')).toBeNull();
    });
});
