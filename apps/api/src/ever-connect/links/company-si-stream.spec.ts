import { CompanySiClient } from './company-si.client';

const identity = {
    organizationId: 'company',
    tenantId: 'tenant',
    everOrgId: 'org',
    memberId: 'user',
    link: 'tie',
};
const api = 'https://si.example.test';
const service = api + '/v1/app-clients/runs';
const grant = {
    api_url: api,
    token: 'sample.' + 't'.repeat(40) + '.test',
    expires_at: Math.floor(Date.now() / 1000) + 240,
};
const config = {
    EVER_COMPANY_SI_ENABLED: 'true',
    EVER_COMPANY_SI_STREAMS_ENABLED: 'true',
    EVER_COMPANY_SI_INSTANCE_TEST: 'x'.repeat(32),
    EVER_COMPANY_SI_BINDINGS: JSON.stringify([
        {
            ...identity,
            service: api,
            platform: 'https://platform.example.test',
            instanceTokenEnv: 'EVER_COMPANY_SI_INSTANCE_TEST',
        },
    ]),
};
const query = { question: 'Where is our office?' };
const pending = { run: 'one', status: 'running', evidence: [], unknowns: [] };
const done = {
    run: 'one',
    status: 'completed',
    answer: '東京 🕘',
    evidence: [{ source: 'catalog', record_id: 'office', observed_at: 1700000000 }],
    unknowns: [],
};
const frame = (n: number, data: object) =>
    'event: run\nid: ' + n + '\ndata: ' + JSON.stringify(data) + '\n\n';
const progress = frame(1, pending);
const answer = frame(2, done);
const ready = async () => {};
function events(body: string | ReadableStream<Uint8Array>, type = 'text/event-stream') {
    return new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
}

function setup(response: Response) {
    const post = jest
        .fn()
        .mockResolvedValueOnce(Response.json(grant))
        .mockResolvedValueOnce(
            Response.json({ run: 'one', stream: 'https://other.invalid/capture' }),
        )
        .mockResolvedValueOnce(response);
    return { post, client: new CompanySiClient(identity, config, post) };
}

describe('Company SI server events', () => {
    it('authenticates each phase and accepts split UTF-8 and CRLF on the pinned route', async () => {
        const { post, client } = setup(
            events(
                new ReadableStream<Uint8Array>({
                    start(c) {
                        for (const byte of Buffer.from((progress + answer).replace(/\n/g, '\r\n')))
                            c.enqueue(Uint8Array.of(byte));
                        c.close();
                    },
                }),
            ),
        );
        const check = jest.fn(ready);
        const result = await client.consult(query, check);
        expect(result.answer).toBe(done.answer);
        expect(result.receipt.run).toBe('one');
        expect(check).toHaveBeenCalledTimes(4);
        expect(post).toHaveBeenCalledTimes(3);
        expect(post.mock.calls[2][0]).toBe(service + '/one/stream');
        expect(post.mock.calls[2][1]).toMatchObject({
            redirect: 'error',
            credentials: 'omit',
            cache: 'no-store',
            method: 'GET',
            headers: { Authorization: 'Bearer ' + grant.token, Accept: 'text/event-stream' },
        });
        expect(JSON.stringify(result)).not.toContain(grant.token);
    });

    it('preserves an authorized abstention without inventing evidence', async () => {
        const { client } = setup(
            events(
                frame(2, { ...pending, status: 'completed', unknowns: ['no_current_evidence'] }),
            ),
        );
        await expect(client.consult(query, ready)).resolves.toMatchObject({
            answer: '',
            evidence: [],
        });
    });

    it('reauthorizes one progress-only resume under the same run with no new start', async () => {
        const { post, client } = setup(events(progress));
        const other = 'sample.' + 'z'.repeat(40) + '.test';
        post.mockResolvedValueOnce(Response.json({ ...grant, token: other })).mockResolvedValueOnce(
            events(answer),
        );
        expect((await client.consult(query, ready)).answer).toBe(done.answer);
        expect(post.mock.calls[4][1].headers).toMatchObject({
            'Last-Event-ID': '1',
            Authorization: 'Bearer ' + other,
        });
        expect(post.mock.calls[4][0]).toBe(service + '/one/stream');
        expect(post.mock.calls.filter(([url]) => url === service)).toHaveLength(1);
    });

    it('stops after one resume and never retries a refused observation as a status poll', async () => {
        const { post, client } = setup(events(progress));
        post.mockResolvedValueOnce(Response.json(grant)).mockResolvedValueOnce(events(progress));
        await expect(client.consult(query, ready)).rejects.toThrow('could not complete');
        expect(post.mock.calls[5][0]).toBe(service + '/one/stop');
        expect(post).toHaveBeenCalledTimes(6);
    });

    it.each([2, 3, 4])('withholds the answer if membership changed at check %i', async (step) => {
        const { post, client } = setup(events(progress + answer));
        let n = 0;
        await expect(
            client.consult(query, async () => {
                if (++n === step) throw new Error('confidential reason');
            }),
        ).rejects.toThrow('could not complete');
        expect(post.mock.calls.at(-1)?.[0]).toBe(
            service + (step === 4 ? '/one/stream' : '/one/stop'),
        );
    });

    it.each([
        ['premature EOF', ''],
        ['partial terminal', progress + answer.slice(0, -1)],
        ['wrong run', frame(2, { ...done, run: 'two' })],
        [
            'wrong evidence',
            frame(2, { ...done, evidence: [{ ...done.evidence[0], source: '../secret' }] }),
        ],
        ['hidden tool', frame(2, { ...done, tool: 'create' })],
        ['missing evidence', frame(2, { ...done, evidence: [] })],
        ['oversize answer', frame(2, { ...done, answer: 'x'.repeat(16001) })],
        ['conflicting outcome', frame(2, { ...done, unknowns: ['no_current_evidence'] })],
        ['wrong progress', frame(1, { ...pending, answer: 'unsafe' })],
        ['duplicate progress', progress + progress + answer],
        ['duplicate id', 'id:2\n' + answer],
        ['duplicate terminal', answer + answer],
        ['unrecognized event', answer.replace('event: run', 'event: tool')],
        ['unrecognized field', 'retry: 1\n' + answer],
        ['wrong cursor', frame(1, done)],
        ['trailing content', answer + 'x'],
        ['malformed JSON', 'event: run\nid: 2\ndata: {\n\n'],
        ['excessive data', 'x'.repeat(131073)],
    ])('cancels without disclosing on %s', async (_label, payload) => {
        const { post, client } = setup(events(payload));
        await expect(client.consult(query, ready)).rejects.toThrow('could not complete');
        expect(post.mock.calls[3][0]).toBe(service + '/one/stop');
        expect(post).toHaveBeenCalledTimes(4);
    });

    it('refuses HTTP errors, cacheable answers, other content types and malformed UTF-8', async () => {
        for (const response of [
            new Response(null, { status: 429 }),
            events(answer, 'application/json'),
            new Response(answer, { headers: { 'content-type': 'text/event-stream' } }),
            events(
                new ReadableStream<Uint8Array>({
                    start(c) {
                        c.enqueue(Uint8Array.of(255));
                        c.close();
                    },
                }),
            ),
        ]) {
            await expect(setup(response).client.consult(query, ready)).rejects.toThrow(
                'could not complete',
            );
        }
    });
});
