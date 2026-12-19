import { CompanySiClient } from './company-si.client';

const identity = {
    tenantId: 'tenant',
    organizationId: 'org',
    memberId: 'member',
    link: 'tie',
    everOrgId: 'company',
};
const platform = 'https://platform.example.test';
const service = 'https://company.example.test';
const installation = 'x'.repeat(48);
const grant = 'sample.grant.signature';
const issuer = platform + '/v1/instances/me/tenant-links/tie/si-app-tokens';
const runs = service + '/v1/app-clients/runs';
const question = 'Have we shipped?';

// Both issuers use the same transport assertions. An SDK trial must use a real build.
const issuers = process.env.TEST_COMPANY_SI_SDK === 'true' ? ['direct', 'sdk'] : ['direct'];

function fixture(issuerMode: string, apiUrl = service) {
    const requests: Request[] = [];
    const transport: typeof fetch = async (url, options) => {
        const request = new Request(url, options);
        requests.push(request);
        const now = Math.floor(Date.now() / 1000);
        if (request.url === issuer) {
            return Response.json({ api_url: apiUrl, token: grant, expires_at: now + 240 });
        }
        if (request.url === runs) return Response.json({ run: 'one' });
        if (request.url !== runs + '/one') throw new Error('Unexpected request');
        return Response.json({
            run: 'one',
            status: 'completed',
            answer: 'yes',
            evidence: [{ source: 'example', record_id: 'one', observed_at: now }],
        });
    };
    const env = {
        EVER_COMPANY_SI_ENABLED: 'true',
        EVER_COMPANY_SI_SDK_TOKENS_ENABLED: String(issuerMode === 'sdk'),
        EVER_COMPANY_SI_INSTANCE_A: installation,
        EVER_COMPANY_SI_BINDINGS: JSON.stringify([
            { ...identity, platform, service, instanceTokenEnv: 'EVER_COMPANY_SI_INSTANCE_A' },
        ]),
    };
    return { client: new CompanySiClient(identity, env, transport), requests };
}

describe.each(issuers)('Company SI %s issuer', (mode) => {
    it('keeps the installation grant and the question on their intended services', async () => {
        const { client, requests } = fixture(mode);
        const recheck = jest.fn().mockResolvedValue(undefined);
        const result = await client.consult({ question }, recheck);
        expect(result.answer).toBe('yes');
        expect(requests.map((request) => [request.method, request.url])).toEqual([
            ['POST', issuer],
            ['POST', runs],
            ['GET', runs + '/one'],
        ]);
        const [issue, start, poll] = requests;
        expect(issue.headers.get('authorization')).toBe('Bearer ' + installation);
        expect(await issue.json()).toEqual({
            person: { local: { member_id: identity.memberId } },
            scopes: ['si:ask'],
        });
        expect(issue).toMatchObject({ redirect: 'error', cache: 'no-store', credentials: 'omit' });
        expect(start.headers.get('authorization')).toBe('Bearer ' + grant);
        expect(poll.headers.get('authorization')).toBe('Bearer ' + grant);
        expect(await start.json()).toEqual({ input: question });
        expect(JSON.stringify(result)).not.toContain(grant);
        expect(JSON.stringify(result)).not.toContain(installation);
    });

    it('stops after the exchange if the grant points at a different service', async () => {
        const { client, requests } = fixture(mode, 'https://other.example.test');
        await expect(client.consult({ question }, jest.fn())).rejects.toThrow();
        expect(requests.map((request) => request.url)).toEqual([issuer]);
    });
});
