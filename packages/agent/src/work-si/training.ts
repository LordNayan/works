import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { WORK_SI_MODEL, type WorkSiTrainingView } from '@ever-works/contracts';
import { digest, type SiteRegistry } from './bindings';
import { bad, record } from './evidence';
import { publicEnabled, type Directory, type DirectoryLoader } from './runtime';
import { stale, type ReleaseStore } from './store';
import { trainingProgress } from './training-progress';
import {
    TrainingRegistry,
    licensedExamples,
    nowSeconds,
    trainingApprovalExpiry,
    validWork,
} from './training-policy';

const unavailable = () => new NotFoundException('Training approval is unavailable.');

function selection(view: WorkSiTrainingView, input: unknown) {
    const {
        digest: reviewed,
        sourceRefs,
        confirmRights,
    } = record(input, ['action', 'revision', 'digest', 'sourceRefs', 'confirmRights']);
    if (reviewed !== view.digest) throw stale();
    if (
        confirmRights !== true ||
        !Array.isArray(sourceRefs) ||
        sourceRefs.length < 1 ||
        sourceRefs.length > 200
    )
        throw bad();
    const refs = new Set(sourceRefs);
    const chosen = view.examples.filter((x) => refs.has(x.sourceRef)).map((x) => x.sourceRef);
    if (chosen.length !== sourceRefs.length) throw bad();
    return {
        consentRef: randomUUID(),
        expiresAt: trainingApprovalExpiry(view.licenseExpiry),
        sourceRefs: chosen,
    };
}

/** A public release alone never grants training rights or starts a paid operation. */
export class Training {
    constructor(
        private readonly registry: SiteRegistry,
        private readonly store: Pick<ReleaseStore, 'read' | 'training'>,
        private readonly load: DirectoryLoader,
        private readonly policies = new TrainingRegistry(),
    ) {}

    available(work: Directory, actor: string) {
        return actor === work.userId && Boolean(this.policies.policy(work));
    }

    private async context(work: Directory) {
        const binding = this.registry.resolve(work);
        const plan = this.policies.policy(work);
        if (!binding || !plan || work.pausedAt || !publicEnabled(work, binding))
            throw unavailable();
        const key = this.registry.signingKey!;
        const { release } = await this.store.read(binding, key);
        if (!release) throw unavailable();
        const examples = licensedExamples(binding, plan, release.sources);
        const snapshot = digest([
            'work-tune-v1',
            WORK_SI_MODEL,
            binding.scope,
            release.id,
            plan,
            examples,
        ]);
        return { key, snapshot, examples, plan, releaseId: release.id };
    }

    async preview(work: Directory): Promise<WorkSiTrainingView> {
        const { key, snapshot, examples, plan, releaseId } = await this.context(work);
        const { revision, decision } = await this.store.training.latest(work.id, key);
        const approval = decision?.digest === snapshot ? decision.approval : undefined;
        return {
            revision,
            digest: snapshot,
            releaseId,
            examples,
            policyEpoch: plan.policyEpoch,
            licenseExpiry: plan.expiresAt,
            ...(approval && approval.expiresAt > nowSeconds() ? { approval } : {}),
        };
    }

    private async current(workId: string) {
        const work = await this.load(workId);
        if (!work) throw unavailable();
        return this.preview(work);
    }

    async ownerView(work: Directory, actor: string) {
        if (work.userId !== actor) throw unavailable();
        const view = await this.preview(work);
        const progress = await trainingProgress(work, view);
        if (progress === undefined) return view;
        const latest = await this.current(work.id);
        if (
            latest.digest !== view.digest ||
            latest.revision !== view.revision ||
            latest.approval?.consentRef !== view.approval?.consentRef
        )
            throw stale();
        return { ...latest, progress };
    }

    async decide(work: Directory, actor: string, input: unknown, recheck: () => Promise<void>) {
        if (work.userId !== actor)
            throw new ForbiddenException('Only the Work owner can approve training.');
        const { action, revision } = record(input, [
            'action',
            'revision',
            'digest',
            'sourceRefs',
            'confirmRights',
        ]);
        const view = await this.preview(work);
        if (revision !== view.revision) throw stale();
        if (action === 'withdraw') {
            record(input, ['action', 'revision']);
            if (!view.approval) throw stale();
        } else if (action !== 'approve' || view.approval) throw bad();
        const approval = action === 'approve' ? selection(view, input) : undefined;
        await recheck();
        const fresh = await this.current(work.id);
        if (fresh.digest !== view.digest || fresh.revision !== revision) throw stale();
        await this.store.training.append(work.id, this.registry.signingKey!, view.revision, {
            actor,
            recordedAt: nowSeconds(),
            digest: view.digest,
            approval,
        });
        return this.current(work.id);
    }

    async material(authorization: string, input: unknown) {
        const { workId, consentRef } = record(input, ['workId', 'consentRef']);
        if (
            !validWork(workId) ||
            typeof consentRef !== 'string' ||
            !this.policies.authorized(workId, authorization)
        )
            throw unavailable();
        const view = await this.current(workId);
        if (view.approval?.consentRef !== consentRef) throw unavailable();
        const selected = new Set(view.approval.sourceRefs);
        const examples = view.examples.filter((x) => selected.has(x.sourceRef));
        const latest = await this.current(workId);
        if (
            latest.revision !== view.revision ||
            latest.approval?.consentRef !== consentRef ||
            !examples.length
        )
            throw unavailable();
        return {
            schema: 1,
            model: WORK_SI_MODEL,
            workId,
            releaseId: latest.releaseId,
            consentRef,
            policyEpoch: latest.policyEpoch,
            expiresAt: latest.approval.expiresAt,
            examples,
        };
    }
}
