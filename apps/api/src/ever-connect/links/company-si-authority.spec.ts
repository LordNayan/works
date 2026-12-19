import { Logger } from '@nestjs/common';
import { appGrant } from './company-si-authority';
import { CompanySiClient } from './company-si.client';

const factory = jest.fn();
jest.mock('@ever-co/connect-sdk', () => ({
    createEverPlatformClient: (options: unknown) => factory(options),
}));

const now = 1800000000;
const identity = {
    tenantId: 'tenant',
    organizationId: 'org',
    memberId: 'member',
    link: 'tie',
    everOrgId: 'company',
};
const route = {
    ...identity,
    platform: 'https://platform.example.test',
    service: 'https://company.example.test',
    instanceTokenEnv: 'EVER_COMPANY_SI_INSTANCE_A',
};
const env = {
    EVER_COMPANY_SI_ENABLED: 'true',
    EVER_COMPANY_SI_INSTANCE_A: 'x'.repeat(48),
    EVER_COMPANY_SI_BINDINGS: JSON.stringify([route]),
};
const token = { api_url: route.service, token: 'sample.grant.signature', expires_at: now + 300 };
const input = { question: 'Have we shipped?' };
const allowed = async () => {};
const make = (post: jest.Mock, useSdk = false) =>
    new CompanySiClient(
        identity,
        {
            ...env,
            EVER_COMPANY_SI_SDK_TOKENS_ENABLED: String(useSdk),
        },
        post,
    );

beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now * 1000);
    factory.mockReset();
});
afterEach(() => {
    jest.restoreAllMocks();
});

it('accepts a five minute capability but never exposes the credential through serialization', () => {
    const grant = appGrant(token, route.service);
    expect(grant.bearer()).toBe(token.token);
    expect(JSON.stringify(grant)).not.toContain(token.token);
    jest.spyOn(Date, 'now').mockReturnValue(token.expires_at * 1000);
    expect(grant.bearer).toThrow();
});

it('refuses excessive, expired, malformed and misdirected grants before the question leaves', async () => {
    for (const delta of [
        { expires_at: now },
        { expires_at: now + 301 },
        { expires_at: now + 1.5 },
        { expires_at: undefined },
        { api_url: 'https://other.example.test' },
        { scopes: ['extra'] },
        { token: 'opaque' },
        { token: 'x.y.' + 'a'.repeat(16384) },
    ]) {
        const post = jest.fn().mockResolvedValueOnce(Response.json({ ...token, ...delta }));
        await expect(make(post).consult(input, allowed)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(post.mock.calls)).not.toContain(input.question);
    }
    for (const response of [
        Response.json(token, { status: 201 }),
        Response.json({ ...token, extra: 'x'.repeat(33000) }),
    ]) {
        const post = jest.fn().mockResolvedValueOnce(response);
        await expect(make(post).consult(input, allowed)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(1);
    }
});

it('rechecks the capability after membership lookup and before displaying a late result', async () => {
    for (const during of ['membership', 'poll']) {
        const expire = () => {
            jest.spyOn(Date, 'now').mockReturnValue(token.expires_at * 1000);
        };
        jest.spyOn(Date, 'now').mockReturnValue(now * 1000);
        const post = jest
            .fn()
            .mockResolvedValueOnce(Response.json(token))
            .mockResolvedValueOnce(Response.json({ run: 'one' }))
            .mockImplementationOnce(async () => {
                expire();
                return Response.json({
                    run: 'one',
                    status: 'completed',
                    answer: 'private',
                    evidence: [{ source: 'example', record_id: 'one', observed_at: now }],
                });
            });
        await expect(
            make(post).consult(input, async () => {
                if (during === 'membership') expire();
            }),
        ).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(during === 'membership' ? 1 : 3);
    }
});

it('uses only the trusted installation, person and service for the SDK operation', async () => {
    const issue = jest.fn().mockResolvedValue(token);
    factory.mockReturnValue({ instances: { tenantLinks: { siAppToken: issue } } });
    const post = jest
        .fn()
        .mockResolvedValueOnce(Response.json({ run: 'one' }))
        .mockResolvedValueOnce(
            Response.json({
                run: 'one',
                status: 'completed',
                answer: 'yes',
                evidence: [{ source: 'example', record_id: 'one', observed_at: now }],
            }),
        );
    await expect(make(post, true).consult(input, allowed)).resolves.toMatchObject({
        answer: 'yes',
    });
    expect(issue).toHaveBeenCalledWith(
        identity.link,
        { local: { member_id: identity.memberId } },
        { instanceToken: env.EVER_COMPANY_SI_INSTANCE_A, apiUrl: route.service },
    );
    expect(factory).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: route.platform }));
    expect(post).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(post.mock.calls)).not.toContain(env.EVER_COMPANY_SI_INSTANCE_A);
});

it('never falls back to direct issuance when the selected SDK is missing, throws or returns a stale grant', async () => {
    const warn = jest.spyOn(Logger, 'warn').mockImplementation(() => {});
    for (const issue of [
        undefined,
        jest.fn().mockRejectedValue(new Error('private upstream text')),
        jest.fn().mockResolvedValue({ ...token, expires_at: now }),
    ]) {
        factory.mockReturnValue({ instances: { tenantLinks: { siAppToken: issue } } });
        const post = jest.fn();
        await expect(make(post, true).consult(input, allowed)).rejects.toThrow(
            'Company SI authorization unavailable',
        );
        expect(post).not.toHaveBeenCalled();
    }
    expect(warn.mock.calls).toEqual([
        ['Company SI SDK capability check failed.', 'CompanySiClient'],
        ['Company SI SDK exchange failed.', 'CompanySiClient'],
    ]);
});
