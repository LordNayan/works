import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { withSummaries } from './knowledge';
import { prepareDraft, draftRequest, reviewedDraft } from './draft';
import { WORK_SI_MODEL, type WorkSiActivation, type WorkSiStatus } from '@ever-works/contracts';
import { type Binding, digest, SiteRegistry, type WorkScope } from './bindings';
import {
    bad,
    candidate,
    groundedAnswer,
    question,
    record,
    retrieve,
    visitorRequest,
} from './evidence';
import {
    planWorkSi,
    type WorkSiRouter,
    type WorkSchema,
} from '../model-routing/model-route-planner.rules';
import type { ModelGateway } from './gateway';
import { type Head, type ReleaseStore, stale } from './store';

export type Directory = WorkScope & { pausedAt?: unknown; configCache?: unknown };
export type DirectoryLoader = (workId: string) => Promise<Directory | null>;
const missing = () => new NotFoundException('Work SI is unavailable for this site.');

function verifiedConsultation(value: unknown, releaseId: string) {
    const response = value as {
        release: string;
        evidence: { id: string; text: string; url: string }[];
    };
    if (
        response?.release !== releaseId ||
        !Array.isArray(response.evidence) ||
        response.evidence.length > 6
    )
        throw missing();

    return response;
}

function validSelection(value: unknown): value is string[] {
    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.length <= 2000 &&
        new Set(value).size === value.length &&
        value.every((slug) => typeof slug === 'string' && slug.length <= 120)
    );
}

function activated(input: unknown): WorkSiActivation {
    const { profile, revision, digest, slugs } = record(input, [
        'profile',
        'revision',
        'digest',
        'slugs',
    ]);
    if (
        typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        typeof profile !== 'string' ||
        typeof digest !== 'string' ||
        !validSelection(slugs)
    )
        throw bad();
    return { profile, revision, digest, slugs };
}

export function publicEnabled(work: Directory, binding: Binding) {
    const config = work.configCache as { aiChat?: Record<string, unknown> } | null;
    const chat = config?.aiChat;
    return (
        chat?.enabled === true &&
        chat.connection === 'work-si' &&
        chat.endpoint === binding.endpoint
    );
}

/** All trusted identities are resolved outside the visitor payload. */
export class WorkSiRuntime {
    constructor(
        readonly registry: SiteRegistry,
        private readonly store: Pick<ReleaseStore, 'read' | 'publish' | 'reserve' | 'knowledge'>,
        private readonly gateway: ModelGateway,
        private readonly load: DirectoryLoader,
        private readonly routing: WorkSiRouter = { planWorkSi },
    ) {}

    requireCapability(binding: Binding, profileId: string, schema: WorkSchema) {
        const profile = binding.profiles.find((item) => item.id === profileId);
        if (
            !profile ||
            !this.routing.planWorkSi({ payer: binding.payer, policy: profile.workPolicy, schema })
        ) {
            throw new ServiceUnavailableException(
                'The assigned model and payer do not support this operation.',
            );
        }
    }

    binding(work: Directory) {
        const binding = this.registry.resolve(work);
        if (!binding || work.pausedAt) throw missing();
        return binding;
    }

    private head(binding: Binding) {
        return this.store.read(binding, this.registry.signingKey!);
    }

    async preview(binding: Binding, items: unknown[]) {
        const base = candidate(binding.scope, items);
        const knowledge = await this.store.knowledge(binding);
        const sources = withSummaries(base.sources, knowledge, binding.knowledge);
        // Bind metadata-only changes to the approval without disclosing internal KB fields.
        const visible = new Set(sources.map((source) => source.slug));
        const active = knowledge.filter((row) => visible.has(row.slug));
        const proof = active.length ? [digest(active)] : [];
        return { sources, digest: digest([binding.scope, sources, ...proof]), knowledge: active };
    }

    async availableEndpoint(work: Directory) {
        const binding = this.registry.resolve(work);
        if (!binding || work.pausedAt) return undefined;
        const { release } = await this.head(binding);
        return release ? binding.endpoint : undefined;
    }

    async status(work: Directory): Promise<WorkSiStatus> {
        const binding = this.binding(work);
        const { revision, release, calls } = await this.head(binding);
        return {
            revision,
            origin: binding.origin,
            discoverable: binding.discoverable,
            model: WORK_SI_MODEL,
            profiles: binding.profiles.map(({ id, label }) => ({ id, label })),
            requestLimit: binding.limit,
            release: release && {
                id: release.id,
                profile: release.profile,
                sourceCount: release.sources.length,
                activatedAt: release.activatedAt,
                remaining: Math.max(0, binding.limit - calls),
                public: publicEnabled(work, binding),
            },
        };
    }

    private async readyDeployment(
        binding: Binding,
        profile: Binding['profiles'][number],
        operation: string,
    ) {
        const deployment = await this.gateway.provision(profile, binding.workId, operation);
        if (deployment.status === 'pending') return undefined;
        if (deployment.status !== 'ready')
            throw new ServiceUnavailableException('Model provisioning failed.');
        const probe = await this.gateway.inspect(profile, deployment.id);
        if (probe.status !== 'ready') throw new ConflictException('Model is not ready.');
        return deployment;
    }

    private async revalidatePublication(
        binding: Binding,
        request: WorkSiActivation,
        loadItems: () => Promise<unknown[]>,
        selected: Set<string>,
    ) {
        const fresh = await this.preview(binding, await loadItems());
        if (fresh.digest !== request.digest) throw stale();
        await this.current(binding);
        const active = fresh.knowledge.filter((row) => selected.has(row.slug));
        return active.length ? { knowledgeDigest: digest(active) } : {};
    }

    async activate(
        work: Directory,
        actor: string,
        input: unknown,
        loadItems: () => Promise<unknown[]>,
    ) {
        const binding = this.binding(work);
        const request = activated(input);
        const profile = binding.profiles.find((row) => row.id === request.profile);
        if (!profile || !this.registry.token(profile)) throw missing();
        this.requireCapability(binding, profile.id, 'directory-answer-v1');
        const operation = digest([
            binding.scope,
            actor,
            request.revision,
            request.digest,
            request.profile,
            [...request.slugs].sort(),
        ]);
        const current = await this.head(binding);
        if (current.release?.operation === operation)
            return { status: 'ready' as const, id: current.release.id };
        if (request.revision !== current.revision) throw stale();
        const preview = await this.preview(binding, await loadItems());
        if (preview.digest !== request.digest) throw stale();
        const selected = new Set(request.slugs);
        const sources = preview.sources.filter((source) => selected.has(source.slug));
        if (sources.length !== selected.size) throw bad();
        await this.current(binding);
        const deployment = await this.readyDeployment(binding, profile, operation);
        if (!deployment) return { status: 'pending' as const };
        const knowledge = await this.revalidatePublication(binding, request, loadItems, selected);
        const id = randomUUID();
        await this.store.publish(binding, this.registry.signingKey!, current.revision, {
            id,
            scope: binding.scope,
            profile: profile.id,
            operation,
            sources,
            ...knowledge,
            approvedBy: actor,
            deployment: deployment.id,
            activatedAt: new Date().toISOString(),
        });
        return { status: 'ready' as const, id };
    }

    async revoke(work: Directory, input: unknown) {
        const { revision } = record(input, ['revision']);
        const binding = this.registry.resolve(work);
        if (!binding) throw missing();
        const head = await this.head(binding);
        if (head.revision !== revision || !head.release) throw stale();
        await this.store.publish(binding, this.registry.signingKey!, head.revision);
        return { status: 'revoked' as const };
    }

    private async current(binding: Binding, visitor = false) {
        const work = await this.load(binding.workId);
        if (!work || this.binding(work).scope !== binding.scope) throw missing();
        if (visitor && !publicEnabled(work, binding)) throw missing();
        return work;
    }

    private async checkRelease(binding: Binding, head: Head, visitor: boolean) {
        await this.current(binding, visitor);
        const current = await this.head(binding);
        if (!current.release || current.revision !== head.revision) throw missing();
    }

    async catalogItem(work: Directory, slug: string) {
        const binding = this.binding(work);
        const head = await this.head(binding);
        const source = head.release?.sources.find((row) => row.slug === slug);
        if (!head.release || !source) throw missing();
        await this.checkRelease(binding, head, true);
        return { release: head.release.id, text: source.title + ' — ' + source.description };
    }

    async publicEvidence(authorization: string, input: unknown) {
        const id = this.registry.workForEvidence(authorization);
        const work = id && (await this.load(id));
        if (!work) throw missing();
        const binding = this.binding(work);
        const fields = record(input, ['release', 'question']);
        const query = question({ question: fields.question });
        if (
            !binding.evidenceTokenEnv ||
            !publicEnabled(work, binding) ||
            query.question.length > 1000
        )
            throw missing();
        const head = await this.head(binding);
        if (!head.release || fields.release !== head.release.id) throw missing();
        this.requireCapability(binding, head.release.profile, 'public-evidence-v1');
        const rows = retrieve(
            this.registry.signingKey!,
            head.release.id,
            head.release.sources,
            query,
            binding.retrieval,
        );
        const evidence = rows.map(({ slug, title, description }) => ({
            id: slug,
            text: title + ' — ' + description,
            url: '/item/' + slug,
        }));
        await this.checkRelease(binding, head, true);
        return { release: head.release.id, audience: 'public', evidence };
    }

    async consult(binding: Binding, input: unknown, expectedRelease?: string) {
        const query = question(record(input, ['question']));
        const head = await this.head(binding);
        const release = head.release;
        if (expectedRelease !== undefined && release?.id !== expectedRelease) throw stale();
        const profile = binding.profiles.find((row) => row.id === release?.profile);
        if (
            !release ||
            !profile ||
            !binding.globalTokenEnv ||
            !binding.evidenceTokenEnv ||
            query.question.length > 1000
        )
            throw missing();
        this.requireCapability(binding, profile.id, 'public-evidence-v1');
        await this.current(binding, true);
        await this.store.reserve(binding, head.revision);
        const raw = await this.gateway.consult(profile, binding.globalTokenEnv, query.question);
        await this.checkRelease(binding, head, true);
        const response = verifiedConsultation(raw, release.id);
        const approved = retrieve(
            this.registry.signingKey!,
            release.id,
            release.sources,
            query,
            binding.retrieval,
        );
        const citations = response.evidence.map((row) => {
            const item = approved.find((candidate) => candidate.slug === row?.id);
            if (
                !item ||
                row.url !== binding.origin + '/item/' + item.slug ||
                row.text !== item.title + ' — ' + item.description
            )
                throw missing();
            return {
                source: item.slug,
                path: '/item/' + item.slug,
                digest: digest(item),
                span: { field: 'description' as const, start: 0, end: item.description.length },
                text: row.text,
            };
        });
        return {
            answer: citations.map((row) => row.text).join('\n'),
            claims: citations.map(({ source, path, digest, span }) => ({
                source,
                path,
                digest,
                span,
            })),
            work_si_release: release.id,
        };
    }

    async draft(
        binding: Binding,
        input: unknown,
        items: unknown[],
        options?: { release: string; operation: string; repair: boolean },
    ) {
        const head = await this.head(binding);
        const release = head.release;
        const profile = binding.profiles.find((row) => row.id === release?.profile);
        if (!release || !profile) throw missing();
        if (options && options.release !== release.id) throw stale();
        this.requireCapability(binding, profile.id, 'directory-draft-v1');
        const request = prepareDraft(input, items);
        const examples = retrieve(
            this.registry.signingKey!,
            release.id,
            release.sources,
            {
                question: request.excerpt,
            },
            binding.retrieval,
        );
        await this.current(binding);
        await this.store.reserve(binding, head.revision);
        const completion = draftRequest(request, examples);
        if (options?.repair)
            completion.system +=
                ' The previous selection was invalid. Return exactly two fields with contiguous, case-sensitive quotations and no extra formatting.';
        const result = await this.gateway.complete(
            profile,
            release.deployment,
            options
                ? digest(['draft-v1', release.id, options.operation, options.repair]).slice(0, 32)
                : randomUUID().replaceAll('-', ''),
            completion,
            'directory-draft-v1',
        );
        await this.checkRelease(binding, head, false);
        return reviewedDraft(release.id, request, result);
    }

    private async visitorBinding(origin: string) {
        const workId = this.registry.workForOrigin(origin);
        const work = workId && (await this.load(workId));
        if (!work) throw missing();
        const binding = this.binding(work);
        if (binding.origin !== origin || !publicEnabled(work, binding)) throw missing();
        return binding;
    }

    async manifest(origin: string) {
        const binding = await this.visitorBinding(origin);
        if (!binding.discoverable) throw missing();
        const head = await this.head(binding);
        if (!head.release) throw missing();
        await this.checkRelease(binding, head, true);
        const sources = head.release.sources.map((row) => ({
            slug: row.slug,
            title: row.title,
            description: row.description,
            path: '/item/' + row.slug,
            digest: digest(row),
        }));
        return { work_si_release: head.release.id, origin, sources };
    }

    async visitor(origin: string, input: unknown) {
        return this.ask(await this.visitorBinding(origin), input, true);
    }

    async ask(binding: Binding, input: unknown, visitor = false, expectedRelease?: string) {
        const query = question(input);
        const head = await this.head(binding);
        const { release } = head;
        if (!release) throw missing();
        if (expectedRelease !== undefined && release.id !== expectedRelease) throw stale();
        const profile = binding.profiles.find((row) => row.id === release.profile);
        if (!profile) throw missing();
        const key = this.registry.signingKey!;
        this.requireCapability(binding, profile.id, 'directory-answer-v1');
        const evidence = retrieve(key, release.id, release.sources, query, binding.retrieval);
        await this.current(binding, visitor);
        await this.store.reserve(binding, head.revision);
        const result = await this.gateway.complete(
            profile,
            release.deployment,
            randomUUID().replaceAll('-', ''),
            visitorRequest(query, evidence),
            'directory-answer-v1',
        );
        await this.checkRelease(binding, head, visitor);
        return groundedAnswer(key, release.id, evidence, result);
    }
}
