import { DISPLAY_ONLY_CONTEXT } from '@ever-works/contracts';
import type { askCompanySi } from '@/app/actions/dashboard/company-si';
import { applyBffWorkspaceScope } from '@/lib/api/bff-scope';
import { getAuthAccessCookie } from '@/lib/auth/cookies';
import { API_URL } from '@/lib/constants';
import { configuredPublicOrigin } from '@/lib/public-origin';

const headers = { 'Cache-Control': 'no-store' };
const refuse = (status: number) => new Response(null, { status, headers });

async function readJson(message: Request | Response, limit: number): Promise<unknown> {
    const reader = message.body?.getReader();
    if (!reader) throw new Error('Empty request');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) throw new Error('Request too large');
            text += decoder.decode(value, { stream: true });
        }
        return JSON.parse(text + decoder.decode());
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}

async function readQuestion(request: Request) {
    const data = (await readJson(request, 8192)) as { orgId?: unknown; question?: unknown };
    if (
        !data ||
        Object.keys(data).length !== 2 ||
        typeof data.orgId !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(data.orgId) ||
        typeof data.question !== 'string' ||
        !data.question.trim() ||
        data.question.length > 1000
    )
        throw new Error('Invalid question');
    return { orgId: data.orgId, question: data.question.trim() };
}

function validReceipt(receipt: Awaited<ReturnType<typeof askCompanySi>>['receipt']) {
    return (
        !!receipt &&
        typeof receipt.run === 'string' &&
        /^[a-zA-Z0-9_-]{1,160}$/.test(receipt.run) &&
        Number.isSafeInteger(receipt.expiresAt) &&
        receipt.expiresAt > Date.now() &&
        [receipt.proof, receipt.digest].every(
            (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x),
        )
    );
}

function publicReply(input: unknown) {
    const { answer, evidence, receipt } = input as Awaited<ReturnType<typeof askCompanySi>>;
    if (
        typeof answer !== 'string' ||
        answer.length > 16000 ||
        !Array.isArray(evidence) ||
        evidence.length > 12 ||
        Boolean(answer) !== Boolean(evidence.length) ||
        !validReceipt(receipt)
    )
        throw new Error('Invalid reply');
    return {
        handling: DISPLAY_ONLY_CONTEXT,
        answer,
        evidence: evidence.map(({ source, recordId, observedAt }) => {
            if (
                typeof source !== 'string' ||
                typeof recordId !== 'string' ||
                !Number.isSafeInteger(observedAt)
            )
                throw new Error('Invalid citation');
            return { source, recordId, observedAt };
        }),
        receipt: {
            run: receipt.run,
            expiresAt: receipt.expiresAt,
            digest: receipt.digest,
            proof: receipt.proof,
        },
    };
}

function matchesSite(request: Request) {
    const origin =
        configuredPublicOrigin() ??
        (process.env.NODE_ENV === 'production' ? null : new URL(request.url).origin);
    if (
        !origin ||
        request.headers.get('origin') !== origin ||
        request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
            'application/json' ||
        request.headers.has('content-encoding') ||
        new URL(request.url).search
    )
        return false;
    return true;
}

async function readReply(result: Response, signal: AbortSignal) {
    if (
        result.status !== 200 ||
        result.redirected ||
        result.headers.get('content-type')?.split(';')[0] !== 'application/json'
    ) {
        await result.body?.cancel();
        return refuse(502);
    }
    const payload = publicReply(await readJson(result, 131072));
    if (signal.aborted) return refuse(502);
    return Response.json(payload, { headers });
}

/** Scope and authenticate the same-origin request. Closing the tab ends observation upstream. */
export async function POST(request: Request) {
    if (
        process.env.NEXT_PUBLIC_COMPANY_SI_CANCEL_ENABLED !== 'true' ||
        process.env.NEXT_PUBLIC_COMPANY_SI_ENABLED !== 'true'
    )
        return refuse(404);
    if (!matchesSite(request)) return refuse(403);
    let input: Awaited<ReturnType<typeof readQuestion>>;
    let upstream: Headers;
    try {
        upstream = applyBffWorkspaceScope(request, {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        });
        input = await readQuestion(request);
    } catch {
        return refuse(400);
    }
    try {
        const token = await getAuthAccessCookie();
        if (!token || request.signal.aborted) return refuse(401);
        upstream.set('authorization', 'Bearer ' + token);
        const result = await fetch(
            API_URL + '/ever-connect/organizations/' + input.orgId + '/si/ask',
            {
                method: 'POST',
                cache: 'no-store',
                credentials: 'omit',
                redirect: 'error',
                headers: upstream,
                signal: request.signal,
                body: JSON.stringify({ question: input.question }),
            },
        );
        return await readReply(result, request.signal);
    } catch {
        return refuse(502);
    }
}
