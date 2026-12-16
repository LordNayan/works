import 'reflect-metadata';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test, type TestingModule } from '@nestjs/testing';
import type { ExecutionContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WORK_SI_MODEL } from '@ever-works/contracts';
import { WorkSiService, WorkSiSiteRegistry } from '@ever-works/agent/services';
import {
    WorkSiRelease,
    WorkSiProposal,
    WorkSiFeedback,
    WorkSiTraining,
} from '@ever-works/agent/entities';
import { WorkSiController, WorkSiVisitorController } from './work-si.controller';
import { AuthService, AuthSessionGuard } from '../auth';
import { applicationCors } from './work-si-cors';
import { checkMember } from '../../test/work-si-member';
import { CreateWorkSiReleases1798360000000 } from '../migrations/1798360000000-CreateWorkSiReleases';
import { CreateWorkSiProposals1798360001000 } from '../migrations/1798360001000-CreateWorkSiProposals';
import { CreateWorkSiTraining1798360002000 } from '../migrations/1798360002000-CreateWorkSiTraining';
import { CreateWorkSiFeedback1798360003000 } from '../migrations/1798360003000-CreateWorkSiFeedback';

// Load only the serving modules. Git, AI plugins and platform auth are outside this HTTP fixture.
jest.mock('@ever-works/agent/services', () => ({
    WorkSiService: jest.requireActual('@src/work-si/work-si.service').WorkSiService,
    WorkSiSiteRegistry: jest.requireActual('@src/work-si/bindings').SiteRegistry,
}));
jest.mock('@ever-works/agent/entities', () => ({
    ...jest.requireActual('@src/entities/work-si-release.entity'),
    ...jest.requireActual('@src/entities/work-si-proposal.entity'),
    ...jest.requireActual('@src/entities/work-si-training.entity'),
    ...jest.requireActual('@src/entities/work-si-feedback.entity'),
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

async function waitForBroker(directory: string, step: string) {
    const until = Date.now() + 60000;
    while (!existsSync(join(directory, step))) {
        if (Date.now() > until) throw new Error('Loopback trial timed out.');
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
}

async function checkTraining(
    base: string,
    admin: string,
    member: Record<string, string>,
    token: string,
    sourceRef: string,
) {
    const url = admin + '/training';
    const write = (body: object) =>
        fetch(url, { method: 'PUT', headers: member, body: JSON.stringify(body) });
    const read = (id: string, headers = {}, workId = 'demo') =>
        fetch(base + '/api/work-si/training-material', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: 'Bearer ' + token,
                ...headers,
            },
            body: JSON.stringify({ workId, consentRef: id }),
        });
    const first = await (await fetch(url, { headers: member })).json();
    for (const [route, body] of [
        ['training-material', { workId: 'demo', consentRef: 'nothing' }],
        ['public-evidence', { release: first.releaseId, question: 'What is Clock?' }],
    ] as const) {
        const denied = await fetch(base + '/api/work-si/' + route, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        expect(denied.status).toBe(404);
    }
    expect((await read('nothing')).status).toBe(404);
    const example = {
        sourceRef,
        classRef: 'directory',
        rightsRef: 'license1',
        prompt: 'What does Clock do?',
        answer: 'Tracks time',
    };
    expect(first.examples).toEqual([example]);
    const approval = {
        action: 'approve',
        revision: 0,
        digest: first.digest,
        sourceRefs: [sourceRef],
        confirmRights: true,
    };
    expect((await write({ ...approval, confirmRights: false })).status).toBe(400);
    expect((await write({ ...approval, sourceRefs: [sourceRef, sourceRef] })).status).toBe(400);
    expect((await write({ ...approval, digest: 'stale' })).status).toBe(409);
    const reply = await write(approval);
    expect(reply.status).toBe(200);
    const {
        approval: { consentRef, expiresAt },
        releaseId,
    } = await reply.json();
    expect((await write(approval)).status).toBe(409);
    expect((await read(consentRef, { origin: 'https://directory.example.com' })).status).toBe(403);
    expect((await read(consentRef, { cookie: 'session=test' })).status).toBe(403);
    expect((await read(consentRef, { authorization: 'Bearer member' })).status).toBe(404);
    expect((await read(consentRef, {}, 'sibling')).status).toBe(404);
    const material = await read(consentRef);
    expect(material.headers.get('cache-control')).toBe('no-store');
    expect(await material.json()).toEqual({
        schema: 1,
        model: WORK_SI_MODEL,
        workId: 'demo',
        releaseId,
        consentRef,
        policyEpoch: 1,
        expiresAt,
        examples: [example],
    });
    // Optional interactive offline integration with another local test process.
    const directory = process.env.WORK_SI_TEST_EXPORT;
    if (directory) {
        if (!isAbsolute(directory) || !base.startsWith('http://127.0.0.1:'))
            throw new Error('Invalid loopback trial.');
        await writeFile(
            join(directory, 'broker.json'),
            JSON.stringify({ origin: base, token, workId: 'demo', releaseId, consentRef }),
            { flag: 'wx', mode: 0o600 },
        );
        await waitForBroker(directory, 'continue');
        if (process.env.LOOPBACK_TRIAL_VIEW) {
            const port = process.env.LOOPBACK_TRIAL_PORT;
            if (!port || !/^[1-9][0-9]{1,4}$/.test(port)) throw new Error('test port');
            Object.assign(process.env, {
                WORK_SI_TRAINING_STATUS_ENABLED: 'true',
                WORK_SI_TRAINING_STATUS_ORIGIN: 'http://127.0.0.1:' + port,
                WORK_SI_STATUS_TOKEN_DEMO: process.env.LOOPBACK_TRIAL_VIEW,
                WORK_SI_TRAINING_STATUS_BINDINGS: JSON.stringify([
                    {
                        workId: 'demo',
                        userId: 'owner',
                        tenantId: 'tenant',
                        organizationId: 'org-a',
                        releaseId,
                        consentRef,
                        policyEpoch: 1,
                        operationId: 'op100',
                        tokenEnv: 'WORK_SI_STATUS_TOKEN_DEMO',
                    },
                ]),
            });
            const denied = await fetch(url, { headers: { authorization: 'Bearer viewer' } });
            expect(denied.status).toBe(404);
            const summary = await fetch(url, { headers: member });
            expect(summary.headers.get('cache-control')).toBe('no-store');
            const result = await summary.json();
            expect(result.progress).toEqual({
                provider: 'local',
                stage: 'registered',
                attempt: 1,
                reservedUnits: 2048,
                wiped: true,
                usage: { units: 50, microUsd: 100 },
            });
            expect(JSON.stringify(result)).not.toContain('op100');
            expect(JSON.stringify(result)).not.toContain(process.env.LOOPBACK_TRIAL_VIEW);
        }
    }
    expect((await write({ action: 'withdraw', revision: 1 })).status).toBe(200);
    expect((await read(consentRef)).status).toBe(404);
    if (directory && process.env.LOOPBACK_TRIAL_VIEW) {
        const after = await (await fetch(url, { headers: member })).json();
        expect(after).not.toHaveProperty('progress');
        expect(after).not.toHaveProperty('approval');
    }
    if (directory) await waitForBroker(directory, 'done');
}

async function startGateway(grant: string) {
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
    return { gateway, url };
}

async function checkDraft(admin: string, member: Record<string, string>) {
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
        const view = await fetch(admin + '/consultation', { headers: member });
        expect(view.status).toBe(200);
        const { releaseId } = await view.json();
        expect(releaseId).toBeTruthy();
        expect((await post('/draft', { ...source, releaseId: 'stale' })).status).toBe(404);
        const response = await post('/draft', { ...source, releaseId });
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
}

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
    const { gateway, url } = await startGateway(grant);
    const trainingToken = randomBytes(32).toString('hex');
    const sourceRef = createHash('sha256')
        .update(JSON.stringify({ slug: 'clock', title: 'Clock', description: 'Tracks time' }))
        .digest('hex');
    const env = {
        WORK_SI_TRAINING_ENABLED: 'true',
        WORK_SI_FEEDBACK_ENABLED: 'true',
        WORK_SI_TRAINING_TOKEN_DEMO: trainingToken,
        WORK_SI_ENABLED: 'true',
        WORK_SI_EVIDENCE_DEMO: process.env.WORK_SI_TEST_EVIDENCE ?? randomBytes(32).toString('hex'),
        WORK_SI_GLOBAL_DEMO: process.env.WORK_SI_TEST_GLOBAL ?? randomBytes(32).toString('hex'),
        WORK_SI_SIGNING_KEY: randomBytes(32).toString('hex'),
        WORK_SI_TOKEN_PILOT: grant,
        WORK_SI_PUBLIC_BINDINGS: JSON.stringify([
            {
                workId: work.id,
                userId: work.userId,
                tenantId: work.tenantId,
                organizationId: work.organizationId,
                epoch: 1,
                payer: 'workspace',
                discoverable: true,
                evidenceTokenEnv: 'WORK_SI_EVIDENCE_DEMO',
                globalTokenEnv: 'WORK_SI_GLOBAL_DEMO',
                training: {
                    tokenEnv: 'WORK_SI_TRAINING_TOKEN_DEMO',
                    policyEpoch: 1,
                    expiresAt: Math.floor(Date.now() / 1000) + 90000,
                    licenses: [{ sourceRef, rightsRef: 'license1' }],
                },
                limit: 10,
                origin,
                endpoint,
                profiles: [
                    {
                        id: 'pilot',
                        label: 'Pilot',
                        gateway: url,
                        tokenEnv: 'WORK_SI_TOKEN_PILOT',
                        workPolicy: {
                            payer: 'workspace',
                            schemas: [
                                'directory-answer-v1',
                                'directory-draft-v1',
                                'public-evidence-v1',
                            ],
                        },
                    },
                ],
            },
        ]),
    };
    const previous = process.env;
    process.env = { ...previous, ...env };
    const db = new DataSource({
        type: 'better-sqlite3',
        database: ':memory:',
        entities: [WorkSiRelease, WorkSiProposal, WorkSiFeedback, WorkSiTraining],
        migrations: [
            CreateWorkSiReleases1798360000000,
            CreateWorkSiProposals1798360001000,
            CreateWorkSiTraining1798360002000,
            CreateWorkSiFeedback1798360003000,
        ],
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
                ensureIsOwner: access,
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
            jest.requireActual('@src/model-routing/model-route-planner.rules'),
        );
        const mod = await Test.createTestingModule({
            controllers: [WorkSiController, WorkSiVisitorController],
            providers: [
                { provide: WorkSiService, useValue: service },
                { provide: AuthService, useValue: { getUser: async (id: string) => ({ id }) } },
            ],
        })
            .overrideGuard(AuthSessionGuard)
            .useValue({
                canActivate(ctx: ExecutionContext) {
                    const req = ctx.switchToHttp().getRequest();
                    const viewer = req.headers.authorization === 'Bearer viewer';
                    req.user = { userId: viewer ? 'viewer' : 'owner', authMethod: 'session' };
                    return viewer || req.headers.authorization === 'Bearer member';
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
        const mixed = { ...member, cookie: 'ambient=1' };
        expect((await fetch(admin, { headers: mixed })).status).toBe(403);
        expect(
            (await fetch(admin + '/revoke', { method: 'POST', headers: mixed, body: '{}' })).status,
        ).toBe(403);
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
        for (const headers of [member, { ...member, origin: 'https://disallowed.example.com' }]) {
            const refused = await fetch(admin, { headers });
            expect(refused.headers.has('access-control-allow-origin')).toBe(false);
            expect(refused.headers.has('access-control-allow-credentials')).toBe(false);
        }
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
        // The withdrawal monitor must read the live Work with the approving actor, even if a
        // membership cache still reports management access after a transfer.
        const catalog = () => service.catalogItem('demo', 'clock', 'org-a', 'tenant', 'owner');
        await expect(catalog()).resolves.toMatchObject({ text: 'Clock — Tracks time' });
        for (const change of [
            { organizationId: 'org-b' },
            { tenantId: 'other' },
            { userId: 'next-owner' },
        ]) {
            const original = { ...work };
            Object.assign(work, change);
            await expect(catalog()).rejects.toThrow();
            Object.assign(work, original);
        }
        await checkTraining(base, admin, member, trainingToken, sourceRef);
        const nextPreview = await (await fetch(admin + '/preview', { headers: member })).json();
        expect(nextPreview.comparison).toMatchObject({
            revision: 1,
            retained: ['clock'],
            changed: [],
        });
        await checkMember(admin, member, origin);
        const manifestUrl = base + '/api/work-si/manifest';
        const machineHeaders = { origin, 'x-api-key': 'ew_int_' + '0'.repeat(64) };
        expect((await fetch(manifestUrl, { headers: machineHeaders })).status).toBe(403);
        expect(
            (await fetch(base + '/api/work-si/ask', { method: 'POST', headers: machineHeaders }))
                .status,
        ).toBe(403);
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
        await checkDraft(admin, member);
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
        expect((await fetch(admin + '/consultation', { headers: member })).status).toBe(404);
        expect((await fetch(admin + '/feedback', { headers: member })).status).toBe(404);
    } finally {
        process.env = previous;
        if (app) await app.close();
        if (db.isInitialized) await db.destroy();
        gateway.close();
    }
}, 230000);
