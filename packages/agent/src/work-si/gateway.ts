import { ServiceUnavailableException } from '@nestjs/common';
import { WORK_SI_MODEL } from '@ever-works/contracts';
import type { Profile } from './bindings';
import { SiteRegistry } from './bindings';

export type Deployment = {
    id: string;
    status: 'pending' | 'ready' | 'failed';
    model: typeof WORK_SI_MODEL;
};
export interface Completion {
    system: string;
    input: string;
    maxTokens: number;
}

export interface ModelGateway {
    consult(profile: Profile, tokenEnv: string, input: string): Promise<unknown>;
    provision(profile: Profile, workId: string, operation: string): Promise<Deployment>;
    inspect(profile: Profile, deployment: string): Promise<Deployment>;
    complete(
        profile: Profile,
        deployment: string,
        operation: string,
        request: Completion,
        schema: 'directory-answer-v1' | 'directory-draft-v1',
    ): Promise<string>;
}

const unavailable = () =>
    new ServiceUnavailableException('The assigned model service is unavailable.');

async function readJson(response: Response) {
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw unavailable();
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 128 * 1024) {
            await reader.cancel();
            throw unavailable();
        }
        chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function deployment(value: Deployment): Deployment {
    if (
        !value ||
        value.model !== WORK_SI_MODEL ||
        typeof value.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id) ||
        !['pending', 'ready', 'failed'].includes(value.status)
    )
        throw unavailable();
    return { id: value.id, status: value.status, model: WORK_SI_MODEL };
}

/** A scoped service grant is never a visitor or member token. No implicit provider fallback. */
export class HostedModelGateway implements ModelGateway {
    constructor(
        private readonly registry: SiteRegistry,
        private readonly transport: typeof fetch = fetch,
    ) {}

    private async call(
        profile: Profile,
        path: string,
        body?: object,
        headers?: Record<string, string>,
    ) {
        const token = this.registry.token(profile);
        if (!token) throw unavailable();
        try {
            const response = await this.transport(profile.gateway + path, {
                method: body ? 'POST' : 'GET',
                credentials: 'omit',
                redirect: 'error',
                signal: AbortSignal.timeout(45000),
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    ...headers,
                },
                body: body && JSON.stringify(body),
            });
            return await readJson(response);
        } catch {
            throw unavailable();
        }
    }

    async provision(profile: Profile, workId: string, operation: string) {
        const result = await this.call(
            profile,
            '/v1/model-deployments',
            {
                scope: `work:${workId}`,
                profile: profile.id,
                work_policy: profile.workPolicy,
                model: WORK_SI_MODEL,
            },
            { 'Idempotency-Key': operation },
        );
        return deployment(result);
    }

    async inspect(profile: Profile, id: string) {
        const result = deployment(
            await this.call(profile, '/v1/model-deployments/' + encodeURIComponent(id)),
        );
        if (result.id !== id) throw unavailable();
        return result;
    }

    async consult(profile: Profile, tokenEnv: string, input: string): Promise<unknown> {
        return this.call({ ...profile, tokenEnv }, '/v1/global/questions', {
            kind: 'public_work',
            input,
        });
    }

    async complete(
        profile: Profile,
        id: string,
        operation: string,
        request: Completion,
        schema: 'directory-answer-v1' | 'directory-draft-v1',
    ): Promise<string> {
        const result = await this.call(
            profile,
            '/v1/chat/completions',
            {
                model: WORK_SI_MODEL,
                work_call: { payer: profile.workPolicy.payer, schema, operation },
                messages: [
                    { role: 'system', content: request.system },
                    { role: 'user', content: request.input },
                ],
                max_tokens: request.maxTokens,
                stream: false,
            },
            { 'X-Ever-Deployment': id, 'Idempotency-Key': operation },
        );
        const text = result?.choices?.[0]?.message?.content;
        if (
            (result?.model && result.model !== WORK_SI_MODEL) ||
            typeof text !== 'string' ||
            !text.trim() ||
            text.length > 12000
        )
            throw unavailable();
        return text.trim();
    }
}
