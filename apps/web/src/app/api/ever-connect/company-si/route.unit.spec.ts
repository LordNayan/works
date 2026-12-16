// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const cookie = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/cookies', () => ({ getAuthAccessCookie: cookie }));
vi.mock('@/lib/constants', () => ({ API_URL: 'https://api.example.test/api' }));

const origin = 'https://app.example.test';
const body = { orgId: 'company', question: 'Where?' };
const receipt = {
    run: 'a',
    digest: 'a'.repeat(64),
    proof: 'b'.repeat(64),
    expiresAt: Date.now() + 300000,
};
const evidence = [{ source: 'works', recordId: 'item', observedAt: 1800000000 }];
const reply = { answer: 'Here', evidence, receipt };
const transport = vi.fn();
function request(input: object = body, headers: Record<string, string> = {}, signal?: AbortSignal) {
    return new Request('http://internal-host/api/ever-connect/company-si', {
        method: 'POST',
        headers: {
            origin,
            'content-type': 'application/json',
            'x-ever-workspace': 'org:alpha',
            referer: origin + '/org/alpha/settings',
            authorization: 'Bearer browser',
            'x-scope-slug': 'sibling',
            cookie: 'private=secret',
            ...headers,
        },
        body: JSON.stringify(input),
        signal,
    });
}
beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_COMPANY_SI_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_COMPANY_SI_CANCEL_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_WEB_URL', origin);
    vi.stubGlobal('fetch', transport);
    cookie.mockResolvedValue('trusted-session');
});
afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('forwards only the tab scope, server credential and explicit question', async () => {
    const req = request();
    transport.mockResolvedValue(
        Response.json({
            ...reply,
            token: 'secret',
            evidence: [{ ...evidence[0], private: 'secret' }],
            receipt: { ...receipt, grant: 'secret' },
        }),
    );
    const response = await POST(req);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
        ...reply,
        handling: 'urn:ever:conversation:display-only:v1',
    });
    const [url, options] = transport.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/ever-connect/organizations/company/si/ask');
    expect(options).toMatchObject({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
    });
    expect(options.signal).toBe(req.signal);
    expect(JSON.parse(options.body)).toEqual({ question: body.question });
    expect(options.headers.get('authorization')).toBe('Bearer trusted-session');
    expect(options.headers.get('x-scope-slug')).toBe('alpha');
    expect(options.headers.has('cookie')).toBe(false);
    expect(options.headers.has('x-ever-workspace')).toBe(false);
});

it('rejects invalid origin, stale scope, credentials, data or disabled switch before sending', async () => {
    for (const req of [
        request(body, { origin: 'https://foreign.invalid' }),
        request(body, { 'x-ever-workspace': 'org:beta' }),
        request(body, { 'content-type': 'text/plain' }),
        request({ ...body, orgId: '../another' }),
        request({ ...body, token: 'secret' }),
        request({ ...body, question: 'x'.repeat(8193) }),
    ])
        expect((await POST(req)).ok).toBe(false);
    cookie.mockResolvedValueOnce(undefined);
    expect((await POST(request())).status).toBe(401);
    vi.stubEnv('NEXT_PUBLIC_COMPANY_SI_CANCEL_ENABLED', 'TRUE');
    expect((await POST(request())).status).toBe(404);
    expect(transport).not.toHaveBeenCalled();
});

it('aborts the upstream request without replay or provider error disclosure', async () => {
    const control = new AbortController();
    transport.mockImplementation(
        (_url, options) =>
            new Promise((_resolve, reject) => {
                options.signal.addEventListener(
                    'abort',
                    () => reject(new Error('private reason')),
                    { once: true },
                );
                control.abort();
            }),
    );
    const response = await POST(request(body, {}, control.signal));
    expect(response.status).toBe(502);
    expect(await response.text()).toBe('');
    expect(transport).toHaveBeenCalledOnce();
});

it('withholds errors, oversized replies and malformed receipts', async () => {
    for (const upstream of [
        new Response('private error', { status: 403 }),
        Response.json({ ...reply, answer: 'x'.repeat(131073) }),
        Response.json({ ...reply, receipt: { ...receipt, run: { token: 'hidden' } } }),
        Response.json({ ...reply, evidence: [] }),
        Response.json({ ...reply, receipt: { ...receipt, expiresAt: 1 } }),
    ]) {
        transport.mockResolvedValueOnce(upstream);
        const response = await POST(request());
        expect(response.status).toBe(502);
        expect(await response.text()).toBe('');
        expect(response.headers.get('cache-control')).toBe('no-store');
    }
});
