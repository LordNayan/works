import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { WORK_SI_MODEL } from '@ever-works/contracts';

async function waitForBroker(directory: string, step: string) {
    const until = Date.now() + 60000;
    while (!existsSync(join(directory, step))) {
        if (Date.now() > until) throw new Error('Loopback trial timed out.');
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
}

export async function checkTraining(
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
            await checkProgress(url, member, releaseId, consentRef);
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

async function checkProgress(
    url: string,
    member: Record<string, string>,
    releaseId: string,
    consentRef: string,
) {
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
