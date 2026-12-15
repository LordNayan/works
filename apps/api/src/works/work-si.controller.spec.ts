import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test, type TestingModule } from '@nestjs/testing';
import type { ExecutionContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WORK_SI_MODEL } from '@ever-works/contracts';
import { WorkSiService, WorkSiSiteRegistry } from '@ever-works/agent/services';
import { WorkSiRelease, WorkSiProposal } from '@ever-works/agent/entities';
import { WorkSiController, WorkSiVisitorController } from './work-si.controller';
import { AuthService, AuthSessionGuard } from '../auth';
import { applicationCors } from './work-si-cors';
import { CreateWorkSiReleases1798360000000 } from '../migrations/1798360000000-CreateWorkSiReleases';
import { CreateWorkSiProposals1798360001000 } from '../migrations/1798360001000-CreateWorkSiProposals';

// Load only the serving modules. Git, AI plugins and platform auth are outside this HTTP fixture.
jest.mock('@ever-works/agent/services', () => ({
    WorkSiService: jest.requireActual('@src/work-si/work-si.service').WorkSiService,
    WorkSiSiteRegistry: jest.requireActual('@src/work-si/bindings').SiteRegistry,
}));
jest.mock('@ever-works/agent/entities', () => ({
    ...jest.requireActual('@src/entities/work-si-release.entity'),
    ...jest.requireActual('@src/entities/work-si-proposal.entity'),
}));
jest.mock('@src/database/repositories/work.repository', () => ({
    WorkRepository: class WorkRepository {},
}));
jest.mock('@src/services/work-ownership.service', () => ({
    WorkOwnershipService: class WorkOwnershipService {},
}));
jest.mock('@src/generators/data-generator/data-generator.service', () => ({
    DataGeneratorService: class DataGeneratorService {},
}));
jest.mock('../auth', () => ({
    ...jest.requireActual('../auth/decorators/user.decorator'),
    ...jest.requireActual('../auth/decorators/public.decorator'),
    AuthService: class AuthService {},
    AuthSessionGuard: class AuthSessionGuard {},
}));

it('migrates, publishes, serves and revokes across the anonymous and authenticated HTTP boundaries', async () => {
    const origin = 'https://directory.example.com';
    const endpoint = 'https://api.example.com/api/work-si/ask';
    const work = {
        id: 'demo',
        userId: 'owner',
        organizationId: 'org-a',
        tenantId: 'tenant',
        kind: 'directory',
        websiteTemplateId: 'classic',
        configCache: { aiChat: { enabled: true, connection: 'work-si', endpoint } },
    };
    const grant = process.env.WORK_SI_TEST_GRANT || randomBytes(32).toString('hex');
    const gateway = createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        const isDraft = body.includes('Timer helps');
        if (request.headers.authorization !== 'Bearer ' + grant) {
            response.writeHead(401).end();
            return;
        }
        response.setHeader('content-type', 'application/json');
        response.end(
            JSON.stringify(
                request.url?.endsWith('/completions')
                    ? {
                          model: WORK_SI_MODEL,
                          choices: [
                              {
                                  message: {
                                      content: isDraft
                                          ? '{"name":"Timer","description":"Timer helps people record working hours."}'
                                          : '{"answer":"It tracks time.","sources":["clock"]}',
                                  },
                              },
                          ],
                      }
                    : { id: 'test', model: WORK_SI_MODEL, status: 'ready' },
            ),
        );
    });
    await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
    const url =
        process.env.WORK_SI_TEST_ORIGIN ??
        'http://127.0.0.1:' + (gateway.address() as AddressInfo).port;
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error('Tests require loopback');
    const env = {
        WORK_SI_ENABLED: 'true',
        WORK_SI_SIGNING_KEY: randomBytes(32).toString('hex'),
        WORK_SI_TOKEN_PILOT: grant,
        WORK_SI_PUBLIC_BINDINGS: JSON.stringify([
            {
                workId: work.id,
                userId: work.userId,
                tenantId: work.tenantId,
                organizationId: work.organizationId,
                epoch: 1,
                discoverable: true,
                limit: 10,
                origin,
                endpoint,
                profiles: [
                    { id: 'pilot', label: 'Pilot', gateway: url, tokenEnv: 'WORK_SI_TOKEN_PILOT' },
                ],
            },
        ]),
    };
    const previous = process.env;
    process.env = { ...previous, ...env };
    const db = new DataSource({
        type: 'better-sqlite3',
        database: ':memory:',
        entities: [WorkSiRelease, WorkSiProposal],
        migrations: [CreateWorkSiReleases1798360000000, CreateWorkSiProposals1798360001000],
    });
    let app: ReturnType<TestingModule['createNestApplication']> | undefined;
    try {
        await db.initialize();
        await db.runMigrations();
        const { ReleaseStore } = jest.requireActual('@src/work-si/store');
        const access = async () => ({ work, id: 'owner' });
        const service = new WorkSiService(
            { findByIdForAccess: async () => work } as never,
            {
                ensureCanView: access,
                ensureCanEdit: access,
                ensureCanManageMembers: access,
            } as never,
            {
                generateReviewedItem: async (
                    _id: string,
                    _user: string,
                    _pipeline: string,
                    tool: (repair: boolean) => Promise<boolean>,
                ) => tool(false),
                getItems: async () => [
                    {
                        slug: 'clock',
                        name: 'Clock',
                        description: 'Tracks time',
                        notes: 'PRIVATE_NOTE',
                    },
                    { slug: 'draft', name: 'Draft', draft: true, description: 'NEVER_SEND' },
                ],
            } as never,
            new ReleaseStore(db),
        );
        const mod = await Test.createTestingModule({
            controllers: [WorkSiController, WorkSiVisitorController],
            providers: [
                { provide: WorkSiService, useValue: service },
                { provide: AuthService, useValue: { getUser: access } },
            ],
        })
            .overrideGuard(AuthSessionGuard)
            .useValue({
                canActivate(ctx: ExecutionContext) {
                    const req = ctx.switchToHttp().getRequest();
                    req.user = { userId: 'owner', authMethod: 'session' };
                    return req.headers.authorization === 'Bearer member';
                },
            })
            .compile();
        app = mod.createNestApplication();
        const sites = new WorkSiSiteRegistry();
        app.enableCors(applicationCors([origin], (value) => Boolean(sites.workForOrigin(value))));
        await app.listen(0, '127.0.0.1');
        const base = await app.getUrl();
        const visitor = base + '/api/work-si/ask';
        const admin = base + '/api/works/demo/si';
        const member = { authorization: 'Bearer member', 'content-type': 'application/json' };
        const question = { question: 'What is Clock?' };
        const ask = (site = origin, headers = {}) =>
            fetch(visitor, {
                method: 'POST',
                headers: { origin: site, 'content-type': 'application/json', ...headers },
                body: JSON.stringify(question),
            });
        expect((await fetch(admin)).status).toBe(403);
        expect((await ask()).status).toBe(404);
        expect((await ask('https://other.example.com')).status).toBe(404);
        expect((await ask(origin, { cookie: 'secret=no' })).status).toBe(403);
        const preflight = await fetch(visitor, { method: 'OPTIONS', headers: { origin } });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
        expect(preflight.headers.has('access-control-allow-credentials')).toBe(false);
        const dashboard = await fetch(admin, { headers: { ...member, origin } });
        expect(dashboard.headers.get('access-control-allow-credentials')).toBe('true');
        const impostor = await ask(origin + '.invalid');
        expect(impostor.status).toBe(404);
        expect(impostor.headers.has('access-control-allow-origin')).toBe(false);
        const browserProof = await fetch(base + '/api/work-si/public-evidence', {
            method: 'POST',
            headers: { origin },
        });
        expect(browserProof.status).toBe(403);
        expect(browserProof.headers.has('access-control-allow-origin')).toBe(false);
        const preview = await (await fetch(admin + '/preview', { headers: member })).json();
        expect(preview.sources.map((row: { slug: string }) => row.slug)).toEqual(['clock']);
        const published = await fetch(admin + '/release', {
            method: 'PUT',
            headers: member,
            body: JSON.stringify({
                digest: preview.digest,
                revision: 0,
                slugs: ['clock'],
                profile: 'pilot',
            }),
        });
        expect(published.status).toBe(200);
        const manifestUrl = base + '/api/work-si/manifest';
        const manifest = await fetch(manifestUrl, { headers: { origin } });
        expect(manifest.headers.get('access-control-allow-origin')).toBe(origin);
        expect(manifest.headers.has('access-control-allow-credentials')).toBe(false);
        expect(manifest.headers.get('cache-control')).toBe('no-store');
        const discovery = await manifest.json();
        expect(discovery).toEqual({
            origin,
            work_si_release: expect.any(String),
            sources: [
                {
                    slug: 'clock',
                    title: 'Clock',
                    description: 'Tracks time',
                    path: '/item/clock',
                    digest: expect.stringMatching(/^[a-f0-9]{64}$/),
                },
            ],
        });
        expect((await fetch(manifestUrl, { headers: { origin, ...member } })).status).toBe(403);
        expect(
            (await fetch(manifestUrl, { headers: { origin: 'https://other.example.com' } })).status,
        ).toBe(404);
        if (
            !process.env.WORK_SI_TEST_ORIGIN ||
            process.env.WORK_SI_TEST_ACTUAL === 'true' ||
            process.env.WORK_SI_TEST_DRAFT === 'true'
        ) {
            const source = {
                url: 'https://timer.example.com',
                excerpt: 'Timer helps people record working hours. It works offline.',
            };
            const post = (path: string, data: object) =>
                fetch(admin + path, {
                    method: 'POST',
                    headers: member,
                    body: JSON.stringify(data),
                });
            const response = await post('/draft', source);
            expect(response.status).toBe(200);
            const draft = await response.json();
            expect(draft.item.name).toBe('Timer');
            expect(await (await post('/draft', source)).json()).toEqual(draft);
            const choice = {
                operation: draft.operation,
                receipt: draft.receipt,
                decision: 'accepted',
            };
            expect((await post('/draft/review', choice)).status).toBe(200);
            expect((await post('/draft/review', choice)).status).toBe(409);
            expect((await post('/draft', source)).status).toBe(409);
        }
        const result = await ask();
        expect(result.headers.get('access-control-allow-origin')).toBe(origin);
        expect(result.headers.has('access-control-allow-credentials')).toBe(false);
        expect(result.headers.get('cache-control')).toBe('no-store');
        expect(await result.json()).toMatchObject({
            answer:
                process.env.WORK_SI_TEST_ACTUAL === 'true'
                    ? expect.stringMatching(/time/i)
                    : 'It tracks time.',
            canvas: { type: 'page', path: '/item/clock' },
            work_si_release: discovery.work_si_release,
            claims: [{ source: 'clock', path: '/item/clock', digest: discovery.sources[0].digest }],
        });
        expect(
            (
                await fetch(admin + '/ask', {
                    method: 'POST',
                    headers: member,
                    body: JSON.stringify(question),
                })
            ).status,
        ).toBe(200);
        expect(
            (
                await fetch(admin + '/revoke', {
                    method: 'POST',
                    headers: member,
                    body: '{"revision":1}',
                })
            ).status,
        ).toBe(200);
        expect((await ask()).status).toBe(404);
        expect((await fetch(manifestUrl, { headers: { origin } })).status).toBe(404);
    } finally {
        process.env = previous;
        if (app) await app.close();
        if (db.isInitialized) await db.destroy();
        gateway.close();
    }
}, 230000);
