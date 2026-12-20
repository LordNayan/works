import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
    SiteBuildSecretRecord,
    type SiteBuildSecretWrite,
} from '../../entities/site-build-secret-record.entity';

/**
 * A push that has not ended after this long is dead (its process was killed). GitHub's client can wait up to an hour
 * for a rate limit to reset before it writes, so this is well above that.
 */
export const DEAD_PUSH_AFTER_MS = 2 * 60 * 60_000;
/** Every try loses only to another deploy of the same repository that changed the row in between. */
const MAX_TRIES = 10;

export interface SiteBuildSecretPushStart {
    readonly pushId: string;
    readonly repository: string;
    /** The row's revision after this push registered itself. */
    readonly revision: number;
    /** Another deploy is writing to the repository: nothing about its secrets is known, now or when this push ends. */
    readonly contended: boolean;
    /** What the platform last wrote. Empty when that is not known. */
    readonly secrets: Readonly<Record<string, SiteBuildSecretWrite>>;
}

/**
 * The record of the Actions secrets the platform wrote in each website repository.
 *
 * Every change is one conditional `UPDATE ... WHERE revision = <the one read>`, so it holds on every database the
 * platform runs on and across API replicas, without a lock a crashed deploy could leave behind.
 */
@Injectable()
export class SiteBuildSecretRecordRepository {
    constructor(
        @InjectRepository(SiteBuildSecretRecord)
        private readonly repository: Repository<SiteBuildSecretRecord>,
    ) {}

    /**
     * Register a push and take the record: it stays "not known" until {@link finishPush} puts it back, so a push that
     * dies half way makes the next one write everything.
     */
    async startPush(input: {
        pushId: string;
        repository: string;
        workId: string;
        publicKeyId: string;
        now?: Date;
    }): Promise<SiteBuildSecretPushStart> {
        const { pushId, repository, workId, publicKeyId } = input;
        const now = input.now ?? new Date();
        for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
            const row = await this.repository.findOne({ where: { repository } });
            if (!row) {
                if (await this.createRow({ repository, workId, publicKeyId, pushId, now })) {
                    return { pushId, repository, revision: 1, contended: false, secrets: {} };
                }
                continue;
            }
            const others = livePushes(row.pushes, now);
            const revision = row.revision + 1;
            const contended = Object.keys(others).length > 0;
            const taken = await this.repository.update(
                { id: row.id, revision: row.revision },
                {
                    revision,
                    publicKeyId,
                    secrets: null,
                    pushes: { ...others, [pushId]: now.toISOString() },
                },
            );
            if (taken.affected === 1) {
                const sameRepository = row.publicKeyId === publicKeyId;
                const known = sameRepository && !contended ? row.secrets : null;
                return { pushId, repository, revision, contended, secrets: known ?? {} };
            }
        }
        throw new Error(`Could not register the deploy's secret writes for ${repository}`);
    }

    /**
     * End a push. What it wrote is recorded only when no other push overlapped it: otherwise GitHub may hold the
     * other one's values, and the next deploy must write them all again. Answers whether it was recorded.
     */
    async finishPush(
        push: SiteBuildSecretPushStart,
        secrets: Readonly<Record<string, SiteBuildSecretWrite>>,
    ): Promise<boolean> {
        for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
            const row = await this.repository.findOne({ where: { repository: push.repository } });
            if (!row) return false;
            const alone = !push.contended && row.revision === push.revision;
            const pushes = { ...(row.pushes ?? {}) };
            delete pushes[push.pushId];
            const ended = await this.repository.update(
                { id: row.id, revision: row.revision },
                {
                    revision: row.revision + 1,
                    secrets: alone ? { ...secrets } : null,
                    pushes: Object.keys(pushes).length > 0 ? pushes : null,
                },
            );
            if (ended.affected === 1) return alone;
        }
        throw new Error(`Could not end the deploy's secret writes for ${push.repository}`);
    }

    /** `false` when another deploy created the row first. */
    private async createRow(input: {
        repository: string;
        workId: string;
        publicKeyId: string;
        pushId: string;
        now: Date;
    }): Promise<boolean> {
        const { repository, workId, publicKeyId, pushId, now } = input;
        try {
            await this.repository.insert({
                repository,
                workId,
                publicKeyId,
                secrets: null,
                pushes: { [pushId]: now.toISOString() },
                revision: 1,
            });
            return true;
        } catch (error) {
            if (await this.repository.exists({ where: { repository } })) return false;
            throw error;
        }
    }
}

/** The registered pushes that may still be writing. One whose start cannot be read counts as live. */
function livePushes(
    pushes: Record<string, string> | null | undefined,
    now: Date,
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(pushes ?? {}).filter(([, startedAt]) => {
            const age = now.getTime() - Date.parse(startedAt);
            return !(age > DEAD_PUSH_AFTER_MS);
        }),
    );
}
