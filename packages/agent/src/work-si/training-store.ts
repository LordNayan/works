import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { WorkSiTrainingView } from '@ever-works/contracts';
import type { DataSource } from 'typeorm';
import { WorkSiTraining } from '../entities/work-si-training.entity';
import { signature, verified } from './evidence';

interface Decision {
    actor: string;
    recordedAt: number;
    digest: string;
    approval?: WorkSiTrainingView['approval'];
}

const material = (workId: string, revision: number, decision: Decision) => [
    'work-si-training-v1',
    workId,
    revision,
    decision,
];

export class TrainingStore {
    constructor(private readonly db: DataSource) {}

    async latest(workId: string, key: string) {
        const row = await this.db.getRepository(WorkSiTraining).findOne({
            where: { workId },
            order: { revision: 'DESC' },
        });
        if (!row) return { revision: 0, decision: undefined };
        const { revision } = row;
        const { decision, mac } = JSON.parse(row.receipt) as { decision: Decision; mac: string };
        if (!verified(key, material(workId, revision, decision), mac))
            throw new ServiceUnavailableException('Invalid training approval.');
        return { revision, decision };
    }

    async append(workId: string, key: string, previous: number, decision: Decision) {
        const revision = previous + 1;
        const mac = signature(key, material(workId, revision, decision));
        const repo = this.db.getRepository(WorkSiTraining);
        try {
            await repo.insert({ workId, revision, receipt: JSON.stringify({ decision, mac }) });
        } catch (error) {
            if (await repo.existsBy({ workId, revision }))
                throw new ConflictException('Training approval changed.');
            throw error;
        }
    }
}
