import { randomBytes } from 'node:crypto';
import { WORK_SI_MODEL, type WorkSiTrainingView } from '@ever-works/contracts';
import { trainingProgress } from './training-progress';

const work = { id: 'demo', userId: 'owner', tenantId: 'tenant', organizationId: 'a' };
const assignment = {
    ...work,
    workId: work.id,
    releaseId: 'published',
    consentRef: 'consent1',
    policyEpoch: 1,
    operationId: 'op100',
    tokenEnv: 'WORK_SI_STATUS_TOKEN_DEMO',
};
const settings = {
    WORK_SI_TRAINING_STATUS_ENABLED: 'true',
    WORK_SI_TRAINING_STATUS_ORIGIN: 'https://broker.example',
    WORK_SI_TRAINING_STATUS_BINDINGS: JSON.stringify([assignment]),
    WORK_SI_STATUS_TOKEN_DEMO: randomBytes(32).toString('hex'),
};
const expiresAt = Math.floor(Date.now() / 1000) + 600;
const view: WorkSiTrainingView = {
    releaseId: 'published',
    revision: 1,
    digest: 'proof',
    policyEpoch: 1,
    licenseExpiry: expiresAt,
    examples: [
        {
            classRef: 'directory',
            prompt: 'private-marker',
            answer: 'private-marker',
            rightsRef: 'lic1',
            sourceRef: 'a',
        },
    ],
    approval: { consentRef: 'consent1', expiresAt, sourceRefs: ['a'] },
};
const query = { workId: 'demo', consentRef: 'consent1', policyEpoch: 1 };
const receipt = {
    ...query,
    schema: 1,
    model: WORK_SI_MODEL,
    status: 'registered',
    attempt: 1,
    reservedUnits: 2048,
    provider: 'local',
    wiped: true,
    settled: true,
    computeUnits: 50,
    microUsd: 100,
};
const expected = {
    provider: 'local',
    stage: 'registered',
    attempt: 1,
    reservedUnits: 2048,
    wiped: true,
    usage: { units: 50, microUsd: 100 },
};

it('uses only the dedicated status key and sends no examples or personal identity', async () => {
    const send = jest.fn(async (_url: string, _options: RequestInit) => Response.json(receipt));
    expect(await trainingProgress(work, view, settings, send as unknown as typeof fetch)).toEqual(
        expected,
    );
    const [url, options] = send.mock.calls[0];
    expect(url).toBe('https://broker.example/v1/tuning/jobs/op100/summary');
    expect(options).toMatchObject({
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + settings.WORK_SI_STATUS_TOKEN_DEMO },
    });
    expect(JSON.parse(String(options.body))).toEqual(query);
    expect(send).toHaveBeenCalledTimes(1);
});

it('does no work without the switch, current consent, exact owner and a unique pinned assignment', async () => {
    const send = jest.fn();
    expect(await trainingProgress(work, view, {}, send)).toBeUndefined();
    expect(
        await trainingProgress(work, { ...view, approval: undefined }, settings, send),
    ).toBeUndefined();
    for (const edit of [
        { userId: 'other' },
        { tenantId: 'other' },
        { organizationId: 'other' },
        { workId: 'sibling' },
        { releaseId: 'old' },
        { consentRef: 'old' },
        { policyEpoch: 2 },
        { operationId: '../other' },
        { tokenEnv: 'WORK_SI_TRAINING_TOKEN_DEMO' },
    ]) {
        const env = {
            ...settings,
            WORK_SI_TRAINING_STATUS_BINDINGS: JSON.stringify([{ ...assignment, ...edit }]),
        };
        expect(await trainingProgress(work, view, env, send)).toBeNull();
    }
    for (const edit of [
        { WORK_SI_TRAINING_STATUS_ORIGIN: 'http://127.0.0.1:9900' },
        { WORK_SI_TRAINING_STATUS_ORIGIN: 'https://broker.example/path' },
        { WORK_SI_TRAINING_STATUS_ORIGIN: 'https://key@broker.example' },
        { WORK_SI_TRAINING_STATUS_BINDINGS: JSON.stringify([assignment, assignment]) },
        { WORK_SI_TRAINING_TOKEN_DEMO: settings.WORK_SI_STATUS_TOKEN_DEMO },
    ])
        expect(await trainingProgress(work, view, { ...settings, ...edit }, send)).toBeNull();
    expect(send).not.toHaveBeenCalled();
});

it('withholds invalid status, stale grants and rotated credentials without blocking withdrawal', async () => {
    for (const edit of [
        { workId: 'other' },
        { consentRef: 'old' },
        { policyEpoch: 2 },
        { provider: 'other' },
        { model: 'other' },
        { schema: 2 },
        { attempt: 0 },
        { wiped: false },
        { settled: false },
        { microUsd: -1 },
        { computeUnits: 2.5 },
        { status: '__proto__' },
        { extra: 'secret' },
    ]) {
        const send = async () => Response.json({ ...receipt, ...edit });
        expect(await trainingProgress(work, view, settings, send)).toBeNull();
    }
    const env = { ...settings };
    expect(
        await trainingProgress(work, view, env, async () => {
            env.WORK_SI_STATUS_TOKEN_DEMO = randomBytes(32).toString('hex');
            return Response.json(receipt);
        }),
    ).toBeNull();
    for (const reply of [
        new Response('', { status: 403 }),
        Response.json('x'.repeat(4100)),
        new Response('not json'),
    ])
        expect(await trainingProgress(work, view, settings, async () => reply)).toBeNull();
});

const trial = process.env.WORK_SI_TEST_BROKER_PORT ? it : it.skip;
trial(
    'reads a scoped receipt from the isolated broker without granting model control',
    async () => {
        const port = process.env.WORK_SI_TEST_BROKER_PORT;
        if (!port || !/^[1-9][0-9]{1,4}$/.test(port)) throw new Error('test port');
        const env = {
            ...settings,
            NODE_ENV: 'test',
            WORK_SI_TRAINING_STATUS_ORIGIN: 'http://127.0.0.1:' + port,
            WORK_SI_STATUS_TOKEN_DEMO: process.env.WORK_SI_TEST_BROKER_VIEW,
        };
        expect(await trainingProgress(work, view, env)).toEqual(expected);
        expect(
            await trainingProgress(work, view, {
                ...env,
                WORK_SI_STATUS_TOKEN_DEMO: settings.WORK_SI_STATUS_TOKEN_DEMO,
            }),
        ).toBeNull();
    },
);
