import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Response as ExpressResponse } from 'express';
import { CompanySiController } from './company-si.controller';
import { CompanySiClient } from './company-si.client';

// These injected services are outside the transport test. Avoid starting the app runtime.
jest.mock('@ever-works/agent/services', () => ({ WorkSiService: class {} }));
jest.mock('../ever-connect.service', () => ({ EverConnectService: class {} }));
jest.mock('../../organizations/organization-membership.service', () => ({
    OrganizationMembershipService: class {},
}));

const identity = {
    tenantId: 'tenant',
    organizationId: 'org',
    everOrgId: 'company',
    memberId: 'member',
    link: 'tie',
};
const ready = async () => {};
const makeEnv = (service: string, stream: boolean) => ({
    EVER_COMPANY_SI_ENABLED: 'true',
    EVER_COMPANY_SI_STREAMS_ENABLED: String(stream),
    EVER_COMPANY_SI_INSTANCE_TEST: 'x'.repeat(48),
    EVER_COMPANY_SI_BINDINGS: JSON.stringify([
        {
            ...identity,
            service,
            platform: service,
            instanceTokenEnv: 'EVER_COMPANY_SI_INSTANCE_TEST',
        },
    ]),
});
const question = { question: 'Which entry?' };
const run = '/v1/app-clients/runs';
const grant = 'sample.' + 't'.repeat(48) + '.test';

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { resolve, promise };
}

async function listen(server: Server) {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

function controller(orgId = 'org', tenantId = 'tenant') {
    return new CompanySiController(
        {
            getRepository: () => ({
                findOneBy: async () => ({ id: 'member' }),
                find: async () => [{ platformLinkId: 'tie', everOrgId: 'company' }],
            }),
        } as never,
        { ensureMember: async () => ({ tenantId: 'tenant' }) } as never,
        { status: async () => ({ status: 'active' }) } as never,
        {} as never,
        { getScope: () => ({ organizationId: orgId, tenantId }) } as never,
    );
}

describe('Company SI disconnects', () => {
    it.each([true, false])(
        'stops the original run if the client leaves while start is pending (stream %s)',
        async (stream) => {
            const abort = new AbortController();
            const api = 'https://si.example.test';
            const post = jest
                .fn()
                .mockResolvedValueOnce(
                    Response.json({
                        api_url: api,
                        token: grant,
                        expires_at: Math.floor(Date.now() / 1000) + 240,
                    }),
                )
                .mockImplementationOnce(async (_url, init) => {
                    abort.abort();
                    expect(init.signal.aborted).toBe(false);
                    return Response.json({ run: 'one' });
                })
                .mockResolvedValueOnce(Response.json({ status: 'stopped' }));
            const client = new CompanySiClient(identity, makeEnv(api, stream), post);
            await expect(client.consult(question, ready, abort.signal)).rejects.toThrow();
            expect(post).toHaveBeenCalledTimes(3);
            expect(post.mock.calls[2][0]).toBe(api + run + '/one/stop');
            expect(post.mock.calls[2][1].signal.aborted).toBe(false);
            await expect(client.consult(question, ready, abort.signal)).rejects.toThrow();
            expect(post).toHaveBeenCalledTimes(3);
        },
    );

    it.each([
        ['other', 'tenant'],
        ['org', 'other'],
    ])('refuses another active workspace or tenant (%s, %s)', async (org, tenant) => {
        const response = { once: jest.fn(), off: jest.fn() };
        const target = controller(org, tenant);
        await expect(
            target.consult('org', { userId: 'owner' } as never, question, response as never),
        ).rejects.toThrow('not connected');
        expect(response.off).toHaveBeenCalledWith('close', response.once.mock.calls[0][1]);
    });

    it.each([true, false])(
        'propagates an HTTP disconnect to exactly one stop (stream %s)',
        async (stream) => {
            const entered = deferred();
            const stopped = deferred();
            const finished = deferred();
            const paths: string[] = [];
            const observed: string[] = [];
            let api = '';
            const service = createServer((req, res) => {
                req.resume();
                res.setHeader('content-type', 'application/json');
                const path = req.url ?? '';
                paths.push(path);
                if (path.endsWith('/si-app-tokens'))
                    return res.end(
                        JSON.stringify({
                            api_url: api,
                            token: grant,
                            expires_at: Math.floor(Date.now() / 1000) + 240,
                        }),
                    );
                if (req.headers.authorization !== 'Bearer ' + grant)
                    return res.writeHead(401).end();
                const one = run + '/one';
                if (path === run) return res.end(JSON.stringify({ run: 'one' }));
                if (path === one + '/stop' && req.method === 'POST') {
                    stopped.resolve();
                    return res.end(JSON.stringify({ status: 'stopped' }));
                }
                const pending = JSON.stringify({
                    run: 'one',
                    status: 'running',
                    evidence: [],
                    unknowns: [],
                });
                if (path === one + '/stream') {
                    res.writeHead(200, {
                        'content-type': 'text/event-stream',
                        'cache-control': 'no-store',
                    });
                    res.write('event: run\nid: 1\ndata: ' + pending + '\n\n');
                    entered.resolve();
                    return;
                }
                if (path === one) {
                    res.end(pending);
                    entered.resolve();
                    return;
                }
                res.writeHead(404).end();
            });
            const member = controller();
            const server = createServer(async (req, res) => {
                req.resume();
                try {
                    await member.consult(
                        'org',
                        { userId: 'owner' } as never,
                        question,
                        res as ExpressResponse,
                    );
                    observed.push('returned');
                } catch {
                    observed.push('withheld');
                } finally {
                    res.end();
                    finished.resolve();
                }
            });
            const before = process.env;
            const abort = new AbortController();
            try {
                api = await listen(service);
                process.env = { ...before, ...makeEnv(api, stream) };
                const origin = await listen(server);
                const call = fetch(origin, { method: 'POST', signal: abort.signal }).catch(
                    () => undefined,
                );
                await entered.promise;
                abort.abort();
                await Promise.all([call, stopped.promise, finished.promise]);
                expect(observed).toEqual(['withheld']);
                expect(paths).toEqual([
                    '/v1/instances/me/tenant-links/tie/si-app-tokens',
                    run,
                    run + '/one' + (stream ? '/stream' : ''),
                    run + '/one/stop',
                ]);
            } finally {
                abort.abort();
                process.env = before;
                for (const host of [server, service]) {
                    host.closeAllConnections();
                    host.close();
                }
            }
        },
        15000,
    );
});
