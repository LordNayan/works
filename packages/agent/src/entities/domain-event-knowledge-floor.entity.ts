import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Minimal replay protection after the domain event payload expires. */
@Entity({ name: 'domain_event_knowledge_floors' })
export class DomainEventKnowledgeFloor {
    @PrimaryColumn({ type: 'varchar', length: 64 })
    scopeHash: string;

    @Column({ type: 'bigint' })
    minimumVersion: string | number;
}
