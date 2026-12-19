import { WORK_SI_ROUTER, type WorkSiRouter } from '../model-routing/model-route-planner.rules';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { canConfigureDirectoryChat } from '@ever-works/contracts';
import { WorkRepository } from '../database/repositories/work.repository';
import { WorkOwnershipService } from '../services/work-ownership.service';
import { DataGeneratorService } from '../generators/data-generator/data-generator.service';
import type { User } from '../entities/user.entity';
import type { Work } from '../entities/work.entity';
import { SiteRegistry } from './bindings';
import { HostedModelGateway } from './gateway';
import { WorkSiRuntime } from './runtime';
import { ReleaseStore } from './store';
import { Training } from './training';
import { compareSources } from './comparison';
import { invite } from './feedback';
import { record, bad, question } from './evidence';
import { prepareDraft } from './draft';
import { selectionRequest, reviewedPipeline } from './proposals';

@Injectable()
export class WorkSiService {
    private readonly registry = new SiteRegistry();
    private readonly runtime: WorkSiRuntime;
    private readonly training: Training;

    constructor(
        private readonly works: WorkRepository,
        private readonly access: WorkOwnershipService,
        private readonly data: DataGeneratorService,
        private readonly store: ReleaseStore,
        @Inject(WORK_SI_ROUTER) routing: WorkSiRouter,
    ) {
        this.training = new Training(this.registry, store, async (id) =>
            this.directory(await this.works.findByIdForAccess(id)),
        );
        this.runtime = new WorkSiRuntime(
            this.registry,
            store,
            new HostedModelGateway(this.registry),
            async (id) => this.directory(await this.works.findByIdForAccess(id)),
            routing,
        );
    }

    private directory(work: Work | null) {
        if (!work || !canConfigureDirectoryChat(work.kind, work.websiteTemplateId)) {
            throw new NotFoundException('Directory unavailable.');
        }
        return work;
    }

    configured(work: Work) {
        return Boolean(this.registry.resolve(work));
    }

    availableEndpoint(work: Work) {
        return this.runtime.availableEndpoint(work);
    }

    private async manager(workId: string, user: User) {
        return this.directory((await this.access.ensureCanManageMembers(workId, user.id)).work);
    }

    async status(workId: string, user: User) {
        const work = await this.manager(workId, user);
        const status = await this.runtime.status(work);
        if (
            status.release &&
            user.id === work.userId &&
            process.env.WORK_SI_FEEDBACK_ENABLED === 'true'
        )
            status.feedbackAvailable = true;
        if (status.release?.public && this.training.available(work, user.id))
            status.trainingAvailable = true;
        return status;
    }

    private async owner(workId: string, user: User) {
        const work = this.directory((await this.access.ensureIsOwner(workId, user.id)).work);
        if (user.id !== work.userId) throw new NotFoundException('Work owner required.');
        return work;
    }

    async trainingView(workId: string, user: User) {
        const view = await this.training.ownerView(await this.owner(workId, user), user.id);
        await this.owner(workId, user);
        return view;
    }

    async trainingDecision(workId: string, user: User, input: unknown) {
        const work = await this.owner(workId, user);
        const result = await this.training.decide(work, user.id, input, async () => {
            await this.owner(workId, user);
        });
        await this.owner(workId, user);
        // Keep the write independent of the status service. Owners can check the first job separately.
        return result.approval && process.env.WORK_SI_TRAINING_STATUS_ENABLED === 'true'
            ? { ...result, progress: null }
            : result;
    }

    trainingMaterial(authorization: string, input: unknown) {
        return this.training.material(authorization, input);
    }

    async preview(workId: string, user: User) {
        const work = await this.manager(workId, user);
        const binding = this.runtime.binding(work);
        const items = await this.data.getItems(work, user);
        const { sources, digest } = await this.runtime.preview(binding, items);
        const head = await this.store.read(binding, this.registry.signingKey!);
        const comparison = compareSources(head, sources);
        const current = this.runtime.binding(await this.manager(workId, user));
        if (current.scope !== binding.scope)
            throw new NotFoundException('Work SI release changed.');
        return { sources, digest, comparison };
    }

    async activate(workId: string, user: User, input: unknown) {
        const work = await this.manager(workId, user);
        return this.runtime.activate(work, user.id, input, async () => {
            await this.manager(workId, user);
            const items = await this.data.getItems(work, user);
            await this.manager(workId, user);
            return items;
        });
    }

    async revoke(workId: string, user: User, input: unknown) {
        return this.runtime.revoke(await this.manager(workId, user), input);
    }

    private async memberRelease(workId: string, user: User) {
        const work = this.directory((await this.access.ensureCanView(workId, user.id)).work);
        const binding = this.runtime.binding(work);
        const { release } = await this.runtime.status(work);
        if (!release) throw new NotFoundException('Work SI is unavailable.');
        const global = Boolean(
            release.public && binding.globalTokenEnv && binding.evidenceTokenEnv,
        );
        return {
            binding,
            view: {
                releaseId: release.id,
                organizationId: work.organizationId ?? null,
                origin: binding.origin,
                global,
            },
        };
    }

    async consultation(workId: string, user: User) {
        const { view } = await this.memberRelease(workId, user);
        await this.access.ensureCanView(workId, user.id);
        return view;
    }

    async memberQuestion(workId: string, user: User, input: unknown) {
        const fields = record(input, ['target', 'question', 'releaseId']);
        const query = question({ question: fields.question });
        if (
            (fields.target !== 'work' && fields.target !== 'global') ||
            query.question.length > 1000
        )
            throw bad();
        const { binding, view } = await this.memberRelease(workId, user);
        if (fields.releaseId !== view.releaseId || (fields.target === 'global' && !view.global))
            throw bad();
        const reply =
            fields.target === 'global'
                ? await this.runtime.consult(binding, { question: query.question }, view.releaseId)
                : await this.runtime.ask(
                      binding,
                      { question: query.question },
                      false,
                      view.releaseId,
                  );
        await this.access.ensureCanView(workId, user.id);
        return {
            feedback:
                process.env.WORK_SI_FEEDBACK_ENABLED === 'true'
                    ? invite(
                          {
                              key: this.registry.signingKey!,
                              binding: binding.scope,
                              release: view.releaseId,
                          },
                          user.id,
                          fields.target,
                          reply.claims.map((row) => row.source),
                      )
                    : undefined,
            answer: reply.answer,
            claims: reply.claims,
            work_si_release: reply.work_si_release,
        };
    }

    private async feedbackScope(workId: string, user: User, ownerOnly: boolean) {
        if (process.env.WORK_SI_FEEDBACK_ENABLED !== 'true') throw new NotFoundException();
        if (ownerOnly) await this.owner(workId, user);
        const { binding, view } = await this.memberRelease(workId, user);
        return { key: this.registry.signingKey!, binding: binding.scope, release: view.releaseId };
    }

    async submitFeedback(workId: string, user: User, input: unknown) {
        const scope = await this.feedbackScope(workId, user, false);
        return this.store.feedback.submit(scope, user.id, input);
    }

    async pendingFeedback(workId: string, user: User) {
        const scope = await this.feedbackScope(workId, user, true);
        const reports = await this.store.feedback.pending(scope);
        const current = await this.feedbackScope(workId, user, true);
        if (scope.binding !== current.binding || scope.release !== current.release)
            throw new NotFoundException();
        return { releaseId: scope.release, reports };
    }

    async resolveFeedback(workId: string, user: User, input: unknown) {
        const scope = await this.feedbackScope(workId, user, true);
        return this.store.feedback.resolve(scope, input);
    }

    async ask(workId: string, user: User, input: unknown) {
        const work = this.directory((await this.access.ensureCanView(workId, user.id)).work);
        const answer = await this.runtime.ask(this.runtime.binding(work), input);
        await this.access.ensureCanView(workId, user.id);
        return answer;
    }

    async consult(workId: string, user: User, input: unknown) {
        const work = this.directory((await this.access.ensureCanView(workId, user.id)).work);
        const answer = await this.runtime.consult(this.runtime.binding(work), input);
        await this.access.ensureCanView(workId, user.id);
        return answer;
    }

    private async reviewScope(workId: string, user: User) {
        const work = this.directory((await this.access.ensureCanEdit(workId, user.id)).work);
        const binding = this.runtime.binding(work);
        const key = this.registry.signingKey!;
        const { release } = await this.store.read(binding, key);
        if (!release) throw new NotFoundException('Work SI is unavailable.');
        return {
            key,
            work,
            binding,
            scope: { binding: binding.scope, actor: user.id, release: release.id },
            profile: release.profile,
        };
    }

    async draft(workId: string, user: User, input: unknown) {
        const { pipeline, source, releaseId } = selectionRequest(input);
        const { key, work, binding, scope, profile } = await this.reviewScope(workId, user);
        if (releaseId !== undefined && releaseId !== scope.release)
            throw new NotFoundException('Work SI release changed.');
        this.runtime.requireCapability(binding, profile, 'directory-draft-v1');
        const items = await this.data.getItems(work, user);
        const evidence = prepareDraft(source, items);
        const recheck = async () => {
            const current = await this.reviewScope(workId, user);
            if (current.scope.binding !== scope.binding || current.scope.release !== scope.release)
                throw new NotFoundException('Work SI release changed.');
        };
        await recheck();
        const result = await this.store.proposals.once(key, scope, evidence, (operation) =>
            reviewedPipeline(
                pipeline,
                (tool) => this.data.generateReviewedItem(workId, user.id, pipeline, tool),
                async (repair) => {
                    await recheck();
                    return this.runtime.draft(binding, source, items, {
                        release: scope.release,
                        operation,
                        repair,
                    });
                },
            ),
        );
        await recheck();
        return result;
    }

    async review(workId: string, user: User, input: unknown) {
        const { key, scope } = await this.reviewScope(workId, user);
        return this.store.proposals.decide(key, scope, input);
    }

    async catalogItem(
        workId: string,
        slug: string,
        organizationId: string,
        tenantId: string,
        userId: string,
    ) {
        const work = this.directory(
            (await this.access.ensureCanManageMembers(workId, userId)).work,
        );
        if (work.organizationId !== organizationId || work.tenantId !== tenantId)
            throw new NotFoundException('Public item unavailable.');
        return this.runtime.catalogItem(work, slug);
    }

    publicEvidence(authorization: string, input: unknown) {
        return this.runtime.publicEvidence(authorization, input);
    }

    manifest(origin: string) {
        return this.runtime.manifest(origin);
    }

    visitor(origin: string, input: unknown) {
        return this.runtime.visitor(origin, input);
    }
}
