'use server';

import { DISPLAY_ONLY_CONTEXT } from '@ever-works/contracts';
import { serverFetch, serverMutation } from '@/lib/api/server-api';
import { getAuthFromCookie } from '@/lib/auth';

interface Assignment {
    catalog?: boolean;
    revision: number;
    policy: string;
    profile: string | null;
    profiles: string[];
}
interface Reply {
    receipt: { run: string; digest: string; expiresAt: number; proof: string };
    answer: string;
    evidence: Array<{ source: string; recordId: string; observedAt: number }>;
}

async function route(orgId: string) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orgId) || !(await getAuthFromCookie()))
        throw new Error('Access denied');
    return '/ever-connect/organizations/' + orgId + '/si';
}

export async function getCompanyModel(orgId: string) {
    return serverFetch<Assignment>(await route(orgId), { cache: 'no-store' });
}

export async function setCompanyModel(orgId: string, data: Omit<Assignment, 'profiles'>) {
    return serverMutation<Assignment>({
        endpoint: await route(orgId),
        method: 'PUT',
        data,
        wrapInData: false,
    });
}

export async function askCompanySi(orgId: string, question: string) {
    const reply = await serverMutation<Reply>({
        endpoint: (await route(orgId)) + '/ask',
        method: 'POST',
        data: { question },
        wrapInData: false,
    });
    return { ...reply, handling: DISPLAY_ONLY_CONTEXT };
}

export async function companyConsultationAvailable(orgId: string) {
    try {
        const result = await serverFetch<{ available: boolean }>(
            (await route(orgId)) + '/consultation',
            { cache: 'no-store' },
        );
        return result?.available === true;
    } catch {
        return false;
    }
}

export async function checkCompanyReply(orgId: string, receipt: Reply['receipt']) {
    return serverMutation<{ current: boolean }>({
        endpoint: (await route(orgId)) + '/check-reply',
        method: 'POST',
        data: receipt,
        wrapInData: false,
    });
}

interface CatalogPreview {
    action: 'share' | 'withdraw';
    workId: string;
    itemSlug: string;
    roles: string[];
    text: string | null;
    revision: number;
    proof: string;
}
export async function previewCompanyCatalog(orgId: string, withdraw: boolean) {
    return serverFetch<CatalogPreview>(
        (await route(orgId)) + '/catalog/' + (withdraw ? 'withdraw' : 'share'),
        { cache: 'no-store' },
    );
}
export async function deliverCompanyCatalog(
    orgId: string,
    approval: Pick<CatalogPreview, 'action' | 'revision' | 'proof'>,
) {
    return serverMutation<{ action: 'share' | 'withdraw'; revision: number }>({
        endpoint: (await route(orgId)) + '/catalog',
        method: 'POST',
        data: approval,
        wrapInData: false,
    });
}

type ConnectionStatus =
    { state: 'none' } | { state: 'connected' | 'pending'; revision: string; allowIdeas: boolean };
type FeedReview = {
    organizationId: string;
    workId: string;
    itemSlug: string;
    text: string;
    binding: string;
    canPropose: boolean;
};

export async function getCompanyConnection(orgId: string) {
    return serverFetch<ConnectionStatus>((await route(orgId)) + '/feed/status', {
        cache: 'no-store',
    });
}

export async function reviewCompanyConnection(orgId: string) {
    const review = await serverFetch<FeedReview>((await route(orgId)) + '/feed', {
        cache: 'no-store',
    });
    if (review.organizationId !== orgId) throw new Error('Review unavailable');
    return review;
}

export async function connectCompanyFeed(orgId: string, binding: string, allowIdeas: boolean) {
    const response = await serverMutation<{
        organizationId: string;
        code: string;
        expiresAt: number;
        revision: string;
        allowIdeas: boolean;
    }>({
        endpoint: (await route(orgId)) + '/feed/connect',
        method: 'POST',
        data: { binding, allowIdeas },
        wrapInData: false,
    });
    if (
        response.organizationId !== orgId ||
        response.allowIdeas !== allowIdeas ||
        !/^[A-Za-z0-9_-]{43}$/.test(response.code) ||
        !Number.isSafeInteger(response.expiresAt) ||
        response.expiresAt <= Date.now()
    )
        throw new Error('Connection unavailable');
    return {
        code: response.code,
        expiresAt: response.expiresAt,
        revision: response.revision,
        allowIdeas: response.allowIdeas,
    };
}

export async function revokeCompanyFeed(orgId: string, revision: string) {
    const response = await serverMutation<{ revoked: boolean }>({
        endpoint: (await route(orgId)) + '/feed/revoke',
        method: 'POST',
        data: { revision },
        wrapInData: false,
    });
    if (response.revoked !== true) throw new Error('Could not revoke connection');
}
