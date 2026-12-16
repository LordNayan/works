import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** No member identifiers, prompts, model output or free-form notes. */
@Entity('work_si_feedback')
@Index('work_si_feedback_queue', ['queue', 'state', 'id'])
export class WorkSiFeedback {
    @PrimaryColumn('varchar', { length: 43 })
    id: string;

    @Column('varchar', { length: 43 })
    queue: string;

    @Column('varchar', { length: 12 })
    state: 'pending' | 'dismissed' | 'reviewed';

    @Column('text')
    report: string;
}
