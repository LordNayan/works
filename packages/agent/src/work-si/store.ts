import {
    Injectable,
    ConflictException,
    HttpException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, LessThan, In, IsNull } from 'typeorm';
import type { WorkSiSource } from '@ever-works/contracts';
import { WorkSiRelease } from '../entities/work-si-release.entity';
import { signature, verified } from './evidence';
import { type Binding, digest } from './bindings';
import { publicSummaries, type KnowledgeRow } from './knowledge';
import { ProposalStore } from './proposals';
import { TrainingStore } from './training-store';
import { FeedbackStore } from './feedback';

export interface Release {
    knowledgeDigest?: string;
    id: string;
    scope: string;
    profile: string;
    deployment: string;
    operation: string;
    approvedBy: string;
    activatedAt: string;
    sources: WorkSiSource[];
}

export interface Head {
    revision: number;
    calls: number;
    release?: Release;
}

export const stale = () =>
    new ConflictException('This Work changed. Refresh the preview before publishing.');

@Injectable()
export class ReleaseStore {
    readonly proposals: ProposalStore;
    readonly training: TrainingStore;
    readonly feedback: FeedbackStore;
    constructor(private readonly db: DataSource) {
        this.proposals = new ProposalStore(db);
        this.training = new TrainingStore(db);
        this.feedback = new FeedbackStore(db);
    }

    async knowledge(binding: Binding) {
        if (!binding.knowledge?.length) return [];
        const rows = await this.db.getRepository<KnowledgeRow>('WorkKnowledgeDocument').find({
            where: {
                workId: binding.workId,
                tenantId: binding.tenantId ?? IsNull(),
                organizationId: IsNull(),
                archivedAt: IsNull(),
                id: In(binding.knowledge.map((grant) => grant.documentId)),
            },
            select: {
                id: true,
                workId: true,
                tenantId: true,
                organizationId: true,
                status: true,
                archivedAt: true,
                description: true,
                revision: true,
                version: true,
                reviewState: true,
                kbDocumentClass: true,
                decision: true,
                consolidation: true,
            },
        });
        return publicSummaries(binding, rows);
    }

    async read(binding: Binding, key: string): Promise<Head> {
        const { workId } = binding;
        const row = await this.db.getRepository(WorkSiRelease).findOneBy({ workId });
        if (!row) return { revision: 0, calls: 0 };
        const { revision, calls } = row;
        const { release, mac } = JSON.parse(row.manifest);
        if (!verified(key, [workId, revision, release], mac)) {
            throw new ServiceUnavailableException('Work SI release integrity check failed.');
        }
        if (release?.scope === binding.scope && release.knowledgeDigest) {
            const selected = new Set(release.sources.map((row: WorkSiSource) => row.slug));
            const knowledge = (await this.knowledge(binding)).filter((row) =>
                selected.has(row.slug),
            );
            if (digest(knowledge) !== release.knowledgeDigest) return { revision, calls };
        }
        // Scope changes revoke a release without disclosing any prior data to the new owner.
        return { revision, calls, release: release?.scope === binding.scope ? release : undefined };
    }

    async publish(binding: Binding, key: string, previous: number, release?: Release) {
        const { workId } = binding;
        const revision = previous + 1;
        const mac = signature(key, [workId, revision, release ?? null]);
        const manifest = JSON.stringify({ release: release ?? null, mac });
        const repo = this.db.getRepository(WorkSiRelease);
        const row = { workId, revision, manifest, calls: 0 };
        if (previous === 0) {
            try {
                await repo.insert(row);
            } catch (error) {
                if (await repo.existsBy({ workId })) throw stale();
                throw error;
            }
        } else {
            const result = await repo.update(
                { workId, revision: previous },
                { revision, manifest, calls: 0 },
            );
            if (result.affected !== 1) throw stale();
        }
    }

    /** Atomic admission across replicas. A timed-out dispatch consumes its reservation. */
    async reserve(binding: Binding, revision: number) {
        const result = await this.db.getRepository(WorkSiRelease).increment(
            {
                workId: binding.workId,
                revision,
                calls: LessThan(binding.limit),
            },
            'calls',
            1,
        );
        if (result.affected !== 1)
            throw new HttpException('Work SI request limit reached or release changed.', 429);
    }
}
