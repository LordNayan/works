import {
    Injectable,
    ConflictException,
    HttpException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, LessThan } from 'typeorm';
import type { WorkSiSource } from '@ever-works/contracts';
import { WorkSiRelease } from '../entities/work-si-release.entity';
import { signature, verified } from './evidence';
import type { Binding } from './bindings';

export interface Release {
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
    constructor(private readonly db: DataSource) {}

    async read(binding: Binding, key: string): Promise<Head> {
        const { workId } = binding;
        const row = await this.db.getRepository(WorkSiRelease).findOneBy({ workId });
        if (!row) return { revision: 0, calls: 0 };
        const { revision, calls } = row;
        const { release, mac } = JSON.parse(row.manifest);
        if (!verified(key, [workId, revision, release], mac)) {
            throw new ServiceUnavailableException('Work SI release integrity check failed.');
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
