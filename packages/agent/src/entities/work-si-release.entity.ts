import { Column, Entity, PrimaryColumn } from 'typeorm';

/** One compare-and-swap head per Work. No credentials, prompts or user messages. */
@Entity('work_si_releases')
export class WorkSiRelease {
    @PrimaryColumn('varchar', { length: 64 })
    workId: string;

    @Column('int')
    revision: number;

    @Column('text')
    manifest: string;

    @Column('int', { default: 0 })
    calls: number;
}
