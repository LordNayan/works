import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Append-only owner decisions. Only identifiers and digests, never training text or credentials. */
@Entity('work_si_training')
export class WorkSiTraining {
    @PrimaryColumn('varchar', { length: 64 })
    workId: string;

    @PrimaryColumn('int')
    revision: number;

    @Column('text')
    receipt: string;
}
