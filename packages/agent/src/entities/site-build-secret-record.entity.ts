import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    Unique,
    UpdateDateColumn,
} from 'typeorm';
import { Work } from './work.entity';
import { ClassToObject } from './types';

/** One Actions secret the platform wrote in a website repository. */
export interface SiteBuildSecretWrite {
    /** Keyed hash (HMAC-SHA-256) of the repository, the name and the value. Never the value, never a plain hash. */
    readonly hash: string;
    /**
     * GitHub's `updated_at` of that write lies between these two (ISO). Outside them the secret was set by someone
     * else since, or the repository is another one.
     */
    readonly from: string;
    readonly to: string;
}

/**
 * What the platform last wrote in one website repository's Actions secrets, so a redeploy writes only the ones that
 * changed. GitHub never returns a secret's value, so this is the only way to tell.
 *
 * Keyed by repository, because two Works can deploy the same one. The record is cleared when a deploy starts writing
 * and put back when it ends, so a deploy that crashed, or two that overlapped, leave "not known", and the next deploy
 * writes every secret. `SiteBuildSecretRecordRepository` holds those rules.
 */
@Entity({ name: 'site_build_secret_records' })
@Unique('uq_site_build_secret_records_repository', ['repository'])
@Index('idx_site_build_secret_records_work', ['workId'])
export class SiteBuildSecretRecord {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    /** `owner/repository`, lower case. */
    @Column({ type: 'varchar', length: 255 })
    repository: string;

    /** The Work whose deploy created the row. Deleting that Work deletes the row. */
    @Column({ type: 'uuid' })
    workId: string;

    @ManyToOne(() => Work, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'workId' })
    work?: ClassToObject<Work>;

    /** The repository's Actions public key when the secrets were written. Another key means another repository. */
    @Column({ type: 'varchar', length: 64, nullable: true })
    publicKeyId?: string | null;

    /** Secret name -> its last write. `null` = not known. */
    @Column({ type: 'simple-json', nullable: true })
    secrets?: Record<string, SiteBuildSecretWrite> | null;

    /** The deploys writing to the repository right now: their id -> when they started (ISO). */
    @Column({ type: 'simple-json', nullable: true })
    pushes?: Record<string, string> | null;

    /** Goes up with every change, so a deploy can tell that no other one started or ended while it was writing. */
    @Column({ type: 'int', default: 0 })
    revision: number;

    @CreateDateColumn()
    createdAt: Date;

    @UpdateDateColumn()
    updatedAt: Date;
}
