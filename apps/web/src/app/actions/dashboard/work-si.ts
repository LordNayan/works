'use server';

import { serverFetch, serverMutation } from '@/lib/api/server-api';
import { getAuthFromCookie } from '@/lib/auth';
import type {
    WorkSiAnswer,
    WorkSiTrainingView,
    WorkSiFeedbackTicket,
    WorkSiReport,
    WorkSiReportReason,
    WorkSiResolution,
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

interface MemberView {
    releaseId: string;
    organizationId: string | null;
    origin: string;
    global: boolean;
}

export async function getWorkConsultation(workId: string) {
    try {
        const view = await serverFetch<MemberView>((await path(workId)) + '/consultation', {
            cache: 'no-store',
        });
        return { ...view, global: view.global && process.env.WORK_SI_GLOBAL_ENABLED === 'true' };
    } catch {
        return null;
    }
}

export async function askWorkConsultation(
    workId: string,
    releaseId: string,
    target: 'work' | 'global',
    question: string,
) {
    if (target === 'global' && process.env.WORK_SI_GLOBAL_ENABLED !== 'true')
        throw new Error('Delegation is disabled');
    return serverMutation<
        Pick<WorkSiAnswer, 'answer' | 'claims' | 'work_si_release'> & {
            feedback?: WorkSiFeedbackTicket;
        }
    >({
        endpoint: (await path(workId)) + '/consultation',
        method: 'POST',
        wrapInData: false,
        data: { target, releaseId, question },
    });
}

export async function reportWorkSiAnswer(
    workId: string,
    ticket: WorkSiFeedbackTicket,
    reason: WorkSiReportReason,
) {
    return serverMutation<{ submitted: boolean }>({
        endpoint: (await path(workId)) + '/feedback',
        method: 'POST',
        wrapInData: false,
        data: { ticket, reason },
    });
}

export async function getWorkSiFeedback(workId: string) {
    return serverFetch<{ releaseId: string; reports: WorkSiReport[] }>(
        (await path(workId)) + '/feedback',
        { cache: 'no-store' },
    );
}

export async function resolveWorkSiFeedback(
    workId: string,
    id: string,
    decision: WorkSiResolution,
) {
    return serverMutation<{ decision: WorkSiResolution }>({
        endpoint: (await path(workId)) + '/feedback',
        method: 'PUT',
        wrapInData: false,
        data: { id, decision },
    });
}
