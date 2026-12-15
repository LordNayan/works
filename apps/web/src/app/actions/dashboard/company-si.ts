'use server';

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
    return serverMutation<Reply>({
        endpoint: (await route(orgId)) + '/ask',
        method: 'POST',
        data: { question },
        wrapInData: false,
    });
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
