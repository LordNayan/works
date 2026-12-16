import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Signed quotation offsets only. A proposal never contains a prompt, source document or model reply. */
@Entity('work_si_proposals')
export class WorkSiProposal {
    @PrimaryColumn('varchar', { length: 64 })
    operation: string;

    @Column('varchar', { length: 64 })
    owner: string;

    @Column('varchar', { length: 16 })
    state: 'pending' | 'ready' | 'accepted' | 'rejected' | 'failed';

    @Column('text')
    selection: string;
}
