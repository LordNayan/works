'use server';

import { serverFetch, serverMutation } from '@/lib/api/server-api';
import { getAuthFromCookie } from '@/lib/auth';
import type {
    WorkSiTrainingView,
    WorkSiTrainingDecision,
    WorkSiActivation,
    WorkSiStatus,
    WorkSiCandidate,
} from '@ever-works/contracts';

async function path(workId: string) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(workId) || !(await getAuthFromCookie()))
        throw new Error('Access denied');
    return '/works/' + workId + '/si';
}

export async function getWorkSi(workId: string) {
    return serverFetch<WorkSiStatus>(await path(workId), { cache: 'no-store' });
}

export async function previewWorkSi(workId: string) {
    return serverFetch<WorkSiCandidate>((await path(workId)) + '/preview', { cache: 'no-store' });
}

export async function publishWorkSi(workId: string, data: WorkSiActivation) {
    return serverMutation<{ status: 'ready' | 'pending'; id?: string }>({
        endpoint: (await path(workId)) + '/release',
        method: 'PUT',
        wrapInData: false,
        data,
    });
}

export async function revokeWorkSi(workId: string, revision: number) {
    return serverMutation<{ status: 'revoked' }>({
        endpoint: (await path(workId)) + '/revoke',
        method: 'POST',
        wrapInData: false,
        data: { revision },
    });
}

export async function draftWorkSiItem(
    workId: string,
    url: string,
    excerpt: string,
    pipeline: 'standard-pipeline' | 'agent-pipeline' = 'standard-pipeline',
) {
    return serverMutation<{
        item: { name: string; description: string; source_url: string };
        operation: string;
        receipt: string;
        release: string;
    }>({
        endpoint: (await path(workId)) + '/draft',
        method: 'POST',
        wrapInData: false,
        data: { url, excerpt, pipeline },
    });
}

export async function reviewWorkSiItem(
    workId: string,
    operation: string,
    receipt: string,
    decision: 'accepted' | 'rejected',
) {
    return serverMutation<{ decision: 'accepted' | 'rejected' }>({
        endpoint: (await path(workId)) + '/draft/review',
        method: 'POST',
        wrapInData: false,
        data: { operation, receipt, decision },
    });
}

export async function reviewWorkSiTraining(workId: string) {
    return serverFetch<WorkSiTrainingView>((await path(workId)) + '/training', {
        cache: 'no-store',
    });
}

export async function decideWorkSiTraining(workId: string, data: WorkSiTrainingDecision) {
    return serverMutation<WorkSiTrainingView>({
        endpoint: (await path(workId)) + '/training',
        method: 'PUT',
        wrapInData: false,
        data,
    });
}
