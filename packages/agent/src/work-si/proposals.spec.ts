import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { InvalidSelection, prepareDraft, reviewedDraft } from './draft';
import { ProposalStore, reviewedPipeline, selectionRequest } from './proposals';
import { WorkSiProposal } from '../entities/work-si-proposal.entity';

const source = {
    url: 'https://timer.example.com',
    excerpt: 'Timer helps people record working hours. It works offline.',
};
const selection = { name: 'Timer', description: 'Timer helps people record working hours.' };
const evidence = prepareDraft(source, []);
const scope = { binding: 'owner-epoch', release: 'alpha', actor: 'editor' };
const draft = reviewedDraft(scope.release, evidence, JSON.stringify(selection));
const key = randomBytes(32).toString('hex');

it('permits one correction only for rejected selections on the agent pipeline', async () => {
    const extract = jest
        .fn()
        .mockRejectedValueOnce(new InvalidSelection())
        .mockResolvedValue(draft);
    const agent = async (tool: (repair: boolean) => Promise<boolean>) => {
        if (!(await tool(false))) await tool(true);
    };
    expect(await reviewedPipeline('agent-pipeline', agent, extract)).toBe(draft);
    expect(extract.mock.calls).toEqual([[false], [true]]);
    extract.mockRejectedValueOnce(new InvalidSelection());
    await expect(reviewedPipeline('standard-pipeline', agent, extract)).rejects.toThrow();
    expect(extract).toHaveBeenCalledTimes(3);
    extract.mockRejectedValueOnce(new Error('gateway failed'));
    await expect(reviewedPipeline('agent-pipeline', agent, extract)).rejects.toThrow(
        'gateway failed',
    );
    expect(extract).toHaveBeenCalledTimes(4);
    expect(selectionRequest({ ...source, releaseId: 'release-1' })).toMatchObject({
        source,
        releaseId: 'release-1',
    });
    for (const releaseId of [null, '', 'wrong/path', 3, {}])
        expect(() => selectionRequest({ ...source, releaseId })).toThrow();
    expect(() => selectionRequest({ ...source, pipeline: 'custom' })).toThrow();
    expect(() => selectionRequest({ ...source, tools: ['publish'] })).toThrow();
});

it('prevents duplicate execution, late tool access and fabricated successes', async () => {
    let late: (repair: boolean) => Promise<boolean>;
    const extract = jest.fn().mockResolvedValue(draft);
    await expect(
        reviewedPipeline(
            'agent-pipeline',
            async (tool) => {
                late = tool;
            },
            extract,
        ),
    ).rejects.toThrow();
    await expect(late!(false)).rejects.toThrow();
    await expect(
        reviewedPipeline(
            'agent-pipeline',
            async (tool) => {
                await tool(false);
                await tool(false);
            },
            extract,
        ),
    ).rejects.toThrow();
    expect(extract).toHaveBeenCalledTimes(1);
});

it.each(['accepted', 'rejected'])(
    'binds %s to one identity, source and release without storing model text',
    async (decision) => {
        const db = await new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [WorkSiProposal],
            synchronize: true,
        }).initialize();
        try {
            const store = new ProposalStore(db);
            const generate = jest.fn().mockResolvedValue(draft);
            const run = () => store.once(key, scope, evidence, generate);
            const results = await Promise.allSettled([run(), run()]);
            expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
            const proposal = await run();
            expect(proposal.item).toEqual(draft.item);
            expect(generate).toHaveBeenCalledWith(proposal.operation);
            expect(generate).toHaveBeenCalledTimes(1);
            const row = await db
                .getRepository(WorkSiProposal)
                .findOneByOrFail({ operation: proposal.operation });
            expect(JSON.stringify(row)).not.toMatch(/Timer|record working|editor|timer.example/);
            const choice = { decision, operation: proposal.operation, receipt: proposal.receipt };
            for (const other of [
                { actor: 'other' },
                { binding: 'changed' },
                { release: 'changed' },
            ]) {
                await expect(store.decide(key, { ...scope, ...other }, choice)).rejects.toThrow();
            }
            await expect(
                store.decide(key, scope, { ...choice, receipt: 'wrong' }),
            ).rejects.toThrow();
            await expect(
                store.decide(key, scope, { ...choice, decision: 'publish' }),
            ).rejects.toThrow();
            await expect(store.decide(key, scope, choice)).resolves.toEqual({ decision });
            await expect(store.decide(key, scope, choice)).rejects.toThrow();
            await expect(run()).rejects.toThrow();
            expect(generate).toHaveBeenCalledTimes(1);
        } finally {
            await db.destroy();
        }
    },
);
