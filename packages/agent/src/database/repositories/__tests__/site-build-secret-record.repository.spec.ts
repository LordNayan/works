import { DataSource, type Repository } from 'typeorm';
import { ENTITIES } from '../../_entities-inventory';
import {
    SiteBuildSecretRecord,
    type SiteBuildSecretWrite,
} from '../../../entities/site-build-secret-record.entity';
import {
    DEAD_PUSH_AFTER_MS,
    SiteBuildSecretRecordRepository,
} from '../site-build-secret-record.repository';

/** Against a real in-memory better-sqlite3 table: the rules live in conditional updates a mock would not check. */
describe('SiteBuildSecretRecordRepository (SQLite)', () => {
    const REPOSITORY = 'acme/crm-website';
    const NOW = new Date('2026-12-20T10:00:00.000Z');
    let dataSource: DataSource;
    let rows: Repository<SiteBuildSecretRecord>;
    let repository: SiteBuildSecretRecordRepository;

    const write = (hash: string): SiteBuildSecretWrite => ({
        hash,
        from: '2026-12-20T09:59:58.000Z',
        to: '2026-12-20T10:00:02.000Z',
    });
    const start = (pushId: string, extra: { publicKeyId?: string; now?: Date } = {}) =>
        repository.startPush({
            pushId,
            repository: REPOSITORY,
            workId: 'work-1',
            publicKeyId: 'key-1',
            now: NOW,
            ...extra,
        });

    beforeAll(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: ENTITIES,
            synchronize: true,
            logging: false,
        });
        await dataSource.initialize();
        // The owning Work row is not under test.
        await dataSource.query('PRAGMA foreign_keys = OFF');
        rows = dataSource.getRepository(SiteBuildSecretRecord);
        repository = new SiteBuildSecretRecordRepository(rows);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    beforeEach(async () => {
        await rows.clear();
    });

    it('knows nothing on the first deploy, and what that deploy wrote on the next one', async () => {
        const first = await start('a');
        expect(first).toMatchObject({ contended: false, secrets: {} });
        await expect(repository.finishPush(first, { WORK_ID: write('h1') })).resolves.toBe(true);

        const second = await start('b');
        expect(second).toMatchObject({ contended: false, secrets: { WORK_ID: write('h1') } });
    });

    it('knows nothing after a deploy that never ended', async () => {
        await repository.finishPush(await start('a'), { WORK_ID: write('h1') });
        await start('killed');

        const later = new Date(NOW.getTime() + DEAD_PUSH_AFTER_MS + 1);
        await expect(start('next', { now: later })).resolves.toMatchObject({
            contended: false,
            secrets: {},
        });
    });

    it('knows nothing when the repository has another public key (it was recreated)', async () => {
        await repository.finishPush(await start('a'), { WORK_ID: write('h1') });
        await expect(start('b', { publicKeyId: 'key-2' })).resolves.toMatchObject({ secrets: {} });
    });

    it('records nothing for two deploys that overlap, whichever ends first', async () => {
        for (const order of [
            [0, 1],
            [1, 0],
        ]) {
            await rows.clear();
            await repository.finishPush(await start('before'), { WORK_ID: write('old') });
            const pushes = [await start('a'), await start('b')];
            expect(pushes.map((push) => push.contended)).toEqual([false, true]);
            expect(pushes[1].secrets).toEqual({});

            for (const index of order) {
                const recorded = await repository.finishPush(pushes[index], {
                    WORK_ID: write(`from-${index}`),
                });
                expect(recorded).toBe(false);
            }
            await expect(start('after')).resolves.toMatchObject({ contended: false, secrets: {} });
        }
    });

    it('does not trust a deploy that started while an earlier one was still writing', async () => {
        const slow = await start('slow');
        const quick = await start('quick');
        await repository.finishPush(quick, { WORK_ID: write('quick') });

        const third = await start('third');
        expect(third.contended).toBe(true);
        await repository.finishPush(slow, { WORK_ID: write('slow') });
        await expect(repository.finishPush(third, { WORK_ID: write('third') })).resolves.toBe(
            false,
        );
        await expect(start('after')).resolves.toMatchObject({ contended: false, secrets: {} });
    });

    it('lets one of two deploys that start at the same moment go first', async () => {
        const pushes = await Promise.all([start('a'), start('b')]);
        expect(pushes.filter((push) => push.contended)).toHaveLength(1);
        expect(await rows.count()).toBe(1);
    });

    it('records nothing when the row is gone (its Work was deleted meanwhile)', async () => {
        const push = await start('a');
        await rows.clear();
        await expect(repository.finishPush(push, { WORK_ID: write('h1') })).resolves.toBe(false);
        expect(await rows.count()).toBe(0);
    });
});
