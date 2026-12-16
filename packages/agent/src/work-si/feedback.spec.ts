import type { DataSource } from 'typeorm';
import { FeedbackStore, invite } from './feedback';
import { WorkSiFeedback } from '../entities/work-si-feedback.entity';

const scope = { binding: 'directory-a', release: 'first', key: 'synthetic' };
const actor = 'member-a';
const report = () => ({ ticket: invite(scope, actor, 'work', ['clock']), reason: 'incorrect' });
function fixture() {
    const repo = { insert: jest.fn(), find: jest.fn(), update: jest.fn() };
    const db = { getRepository: jest.fn().mockReturnValue(repo) };
    return { store: new FeedbackStore(db as unknown as DataSource), repo, db };
}
it.each([{ binding: 'directory-b' }, { release: 'second' }, { key: 'new-key' }])(
    'refuses tickets outside their issuing scope %p',
    async (patch) => {
        const { store, repo } = fixture();
        await expect(store.submit({ ...scope, ...patch }, actor, report())).rejects.toMatchObject({
            status: 400,
        });
        expect(repo.insert).not.toHaveBeenCalled();
    },
);
it('refuses a replay by a different member and a relabeled target', async () => {
    const { store, repo } = fixture();
    const item = report();
    await expect(store.submit(scope, 'member-b', item)).rejects.toMatchObject({ status: 400 });
    item.ticket.target = 'global';
    await expect(store.submit(scope, actor, item)).rejects.toMatchObject({ status: 400 });
    expect(repo.insert).not.toHaveBeenCalled();
});
it('rejects expired tickets including the exact deadline', async () => {
    const { store, repo } = fixture();
    const item = report();
    const time = jest.spyOn(Date, 'now').mockReturnValue(item.ticket.expiresAt);
    try {
        await expect(store.submit(scope, actor, item)).rejects.toMatchObject({ status: 400 });
    } finally {
        time.mockRestore();
    }
    expect(repo.insert).not.toHaveBeenCalled();
});
it('uses only the feedback repository, never a training or approval table', async () => {
    const { store, repo, db } = fixture();
    const item = report();
    await store.submit(scope, actor, item);
    const row = repo.insert.mock.calls[0][0];
    const stored = JSON.stringify(row);
    for (const text of [actor, scope.binding, item.ticket.mac, item.ticket.nonce])
        expect(stored).not.toContain(text);
    repo.find.mockResolvedValue([row]);
    expect(await store.pending(scope)).toEqual([
        { id: row.id, target: 'work', sources: ['clock'], reason: 'incorrect' },
    ]);
    repo.update.mockResolvedValue({ affected: 1 });
    await store.resolve(scope, { id: row.id, decision: 'dismissed' });
    expect(repo.update).toHaveBeenCalledWith(
        { id: row.id, state: 'pending', queue: row.queue },
        { state: 'dismissed' },
    );
    expect(db.getRepository.mock.calls).toEqual([
        [WorkSiFeedback],
        [WorkSiFeedback],
        [WorkSiFeedback],
    ]);
    row.report = row.report.replace('clock', 'tampered');
    await expect(store.pending(scope)).rejects.toMatchObject({ status: 503 });
});
