'use server';

import { serverFetch, serverMutation } from '@/lib/api/server-api';
import { getAuthFromCookie } from '@/lib/auth';

interface Assignment {
    revision: number;
    policy: string;
    profile: string | null;
    profiles: string[];
}
interface Reply {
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
