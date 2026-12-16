import { EventEmitter2 } from '@nestjs/event-emitter';
import type { DataSource } from 'typeorm';
import { DomainEvent } from '../../entities/domain-event.entity';
import { DomainEventKnowledgeFloor } from '../../entities/domain-event-knowledge-floor.entity';
import { knowledgeKey, retainKnowledgeFloors } from '../knowledge-retention';
import { DomainEventRelayState } from '../../entities/domain-event-relay-state.entity';
import {
    DomainEventCursorExpiredError,
    DomainEventFeedService,
} from '../domain-event-feed.service';
import { DomainEventRelayService } from '../domain-event-relay.service';
import { DomainEventRetentionService } from '../domain-event-retention.service';
import {
    createDomainEventsDataSource,
    ORG_A,
    recordMany,
    resetDomainEventsTables,
} from './domain-events.test-helpers';

describe('DomainEventRetentionService', () => {
    let dataSource: DataSource;
    let retention: DomainEventRetentionService;
    const NOW = new Date('2026-10-15T18:00:00Z');
    const DAY = 24 * 60 * 60 * 1000;

    beforeAll(async () => {
        dataSource = await createDomainEventsDataSource();
        retention = new DomainEventRetentionService(dataSource);
    });

    beforeEach(async () => {
        await resetDomainEventsTables(dataSource);
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) await dataSource.destroy();
    });

    async function dispatchAt(when: Date): Promise<void> {
        // A relay whose own hourly retention is a no-op, so only the explicit purge below deletes.
        const idle = {
            purge: async () => ({ deleted: 0, floor: '0' }),
        } as unknown as DomainEventRetentionService;
        const relay = new DomainEventRelayService(dataSource, idle, new EventEmitter2());
        await relay.tick(when);
        await relay.stop();
    }

    it('deletes dispatched rows older than the window, keeps newer ones and records the floor', async () => {
        await recordMany(dataSource, 2);
        await dispatchAt(new Date(NOW.getTime() - 40 * DAY));
        await recordMany(dataSource, 1);
        await dispatchAt(new Date(NOW.getTime() - 1 * DAY));

        const result = await retention.purge(NOW, 30);
        expect(result).toEqual({ deleted: 2, floor: '2' });
        const left = await dataSource.getRepository(DomainEvent).find();
        expect(left.map((row) => String(row.seq))).toEqual(['3']);
    });

    it('never deletes an undispatched row, whatever its age', async () => {
        await recordMany(dataSource, 1, () => ({
            occurredAt: new Date(NOW.getTime() - 400 * DAY),
        }));
        expect(await retention.purge(NOW, 30)).toEqual({ deleted: 0, floor: '0' });
        expect(await dataSource.getRepository(DomainEvent).count()).toBe(1);
    });

    it('makes the feed answer cursor_expired below the floor', async () => {
        await recordMany(dataSource, 2);
        await dispatchAt(new Date(NOW.getTime() - 40 * DAY));
        await retention.purge(NOW, 30);
        const feed = new DomainEventFeedService(dataSource);
        await expect(
            feed.readPage({ organizationIds: [ORG_A], after: '1' }),
        ).rejects.toBeInstanceOf(DomainEventCursorExpiredError);
        await expect(
            feed.readPage({ organizationIds: [ORG_A], after: '2' }),
        ).resolves.toMatchObject({
            events: [],
        });
    });

    it('keeps the original event and cursor when a floor cannot be raised', async () => {
        const [row] = await recordMany(dataSource, 1);
        const events = dataSource.getRepository(DomainEvent);
        await events.update(row.outboxSeq, {
            aggregateType: 'kb_document',
            aggregateVersion: 5,
            type: 'kb.document.archived',
            seq: 1,
            dispatchedAt: new Date(NOW.getTime() - 40 * DAY),
        });
        const floors = dataSource.getRepository(DomainEventKnowledgeFloor);
        const key = knowledgeKey(row.tenantId, row.organizationId, row.aggregateId);
        await floors.insert({ scopeHash: key, minimumVersion: '2' });
        const write = jest
            .spyOn(floors, 'update')
            .mockResolvedValueOnce({ affected: 0, generatedMaps: [], raw: [] });
        try {
            await expect(retention.purge(NOW, 30)).rejects.toThrow(
                'Unconfirmed knowledge retention floor',
            );
        } finally {
            write.mockRestore();
        }
        expect(await events.count()).toBe(1);
        const relay = await dataSource
            .getRepository(DomainEventRelayState)
            .findOneByOrFail({ id: 'relay' });
        expect(String(relay.retentionFloorSeq)).toBe('0');
        expect(await retention.purge(NOW, 30)).toEqual({ deleted: 1, floor: '1' });
        expect(Number((await floors.findOneByOrFail({ scopeHash: key })).minimumVersion)).toBe(6);
    });

    it('compacts multiple batches and preserves the strongest version in any order', async () => {
        const batch = Array.from({ length: 431 }, (_, i) => ({
            aggregateType: 'kb_document',
            aggregateId: 'k-' + i,
            tenantId: null,
            organizationId: ORG_A,
            type: 'kb.document.updated',
            aggregateVersion: 2,
        }));
        await retainKnowledgeFloors(dataSource, [
            ...batch,
            { ...batch[400], visibility: 'private' },
        ]);
        await retainKnowledgeFloors(dataSource, [...batch].reverse());
        const floors = dataSource.getRepository(DomainEventKnowledgeFloor);
        expect(await floors.count()).toBe(batch.length);
        const scopeHash = knowledgeKey(null, ORG_A, 'k-400');
        expect(Number((await floors.findOneByOrFail({ scopeHash })).minimumVersion)).toBe(3);
        expect(knowledgeKey('', ORG_A, 'k-400')).not.toBe(scopeHash);
    });

    it('never lowers the floor', async () => {
        await dataSource
            .getRepository(DomainEventRelayState)
            .update({ id: 'relay' }, { retentionFloorSeq: 50 });
        await recordMany(dataSource, 1);
        await dispatchAt(new Date(NOW.getTime() - 40 * DAY));
        expect(await retention.purge(NOW, 30)).toEqual({ deleted: 1, floor: '50' });
    });
});
