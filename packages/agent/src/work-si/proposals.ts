import { ConflictException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { WorkSiProposal } from '../entities/work-si-proposal.entity';
import { bad, record, signature, verified } from './evidence';
import { InvalidSelection, type prepareDraft, reviewedDraft } from './draft';

type Draft = ReturnType<typeof reviewedDraft>;
type Evidence = ReturnType<typeof prepareDraft>;
type Scope = { binding: string; actor: string; release: string };
const changed = () =>
    new ConflictException('This proposal is busy, out of date or already reviewed.');
function owner(key: string, scope: Scope) {
    return signature(key, ['review-owner-v1', scope.binding, scope.release, scope.actor]);
}

export function selectionRequest(input: unknown) {
    const {
        pipeline = 'standard-pipeline',
        url,
        excerpt,
        releaseId,
    } = record(input, ['pipeline', 'url', 'excerpt', 'releaseId']);
    if (
        releaseId !== undefined &&
        (typeof releaseId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(releaseId))
    )
        throw bad();
    if (pipeline !== 'agent-pipeline' && pipeline !== 'standard-pipeline') throw bad();
    return { pipeline, releaseId, source: { url, excerpt } };
}

function serialize(key: string, operation: string, evidence: Evidence, result: Draft) {
    const offsets = [result.item.name, result.item.description].map((text) => [
        evidence.excerpt.indexOf(text),
        text.length,
    ]);
    const mac = signature(key, [operation, offsets, result.receipt]);
    return JSON.stringify({ offsets, receipt: result.receipt, mac });
}
function restore(
    key: string,
    operation: string,
    release: string,
    evidence: Evidence,
    selection: string,
) {
    const { offsets, receipt, mac } = JSON.parse(selection);
    if (!verified(key, [operation, offsets, receipt], mac)) throw changed();
    const [name, description] = offsets.map(([start, length]: number[]) =>
        evidence.excerpt.slice(start, start + length),
    );
    const result = reviewedDraft(release, evidence, JSON.stringify({ name, description }));
    if (result.receipt !== receipt) throw changed();
    return result;
}

export class ProposalStore {
    constructor(private readonly db: DataSource) {}

    async once(
        key: string,
        scope: Scope,
        evidence: Evidence,
        generate: (operation: string) => Promise<Draft>,
    ) {
        const actor = owner(key, scope);
        // Equal inputs share one slot even if the caller switches pipelines or repeats a request.
        const operation = signature(key, ['review-v1', actor, evidence.source, evidence.excerpt]);
        const table = this.db.getRepository(WorkSiProposal);
        try {
            await table.insert({ operation, owner: actor, state: 'pending', selection: '' });
        } catch (error) {
            const row = await table.findOneBy({ operation, owner: actor });
            if (!row) throw error;
            if (row.state !== 'ready') throw changed();
            return {
                ...restore(key, operation, scope.release, evidence, row.selection),
                operation,
            };
        }
        try {
            const draft = await generate(operation);
            if (draft.release !== scope.release) throw changed();
            const selection = serialize(key, operation, evidence, draft);
            const result = await table.update(
                { operation, owner: actor, state: 'pending' },
                { selection, state: 'ready' },
            );
            if (result.affected !== 1) throw changed();
            return { ...draft, operation };
        } catch (error) {
            await table.update({ operation, owner: actor, state: 'pending' }, { state: 'failed' });
            throw error;
        }
    }

    async decide(key: string, scope: Scope, input: unknown) {
        const { operation, receipt, decision } = record(input, [
            'operation',
            'receipt',
            'decision',
        ]);
        if (
            typeof operation !== 'string' ||
            typeof receipt !== 'string' ||
            (decision !== 'accepted' && decision !== 'rejected')
        )
            throw bad();
        const table = this.db.getRepository(WorkSiProposal);
        const actor = owner(key, scope);
        const row = await table.findOneBy({ operation, owner: actor });
        if (!row || row.state !== 'ready') throw changed();
        const stored = JSON.parse(row.selection);
        if (
            stored.receipt !== receipt ||
            !verified(key, [operation, stored.offsets, receipt], stored.mac)
        )
            throw changed();
        const result = await table.update(
            { operation, owner: actor, state: 'ready', selection: row.selection },
            { state: decision },
        );
        if (result.affected !== 1) throw changed();
        return { decision };
    }
}

/** Host controls the number and order of calls. A plugin only learns whether extraction worked. */
export async function reviewedPipeline(
    pipeline: string,
    invoke: (tool: (repair: boolean) => Promise<boolean>) => Promise<void>,
    extract: (repair: boolean) => Promise<Draft>,
) {
    let calls = 0;
    let active = true;
    let canRepair = false;
    let result: Draft | undefined;
    async function tool(repair: boolean) {
        if (!active || result) throw changed();
        if (repair ? !canRepair || calls !== 1 : calls !== 0) throw changed();
        calls++;
        canRepair = false;
        try {
            result = await extract(repair);
            return true;
        } catch (error) {
            if (!(error instanceof InvalidSelection)) throw error;
            canRepair = pipeline === 'agent-pipeline' && calls === 1;
            return false;
        }
    }
    try {
        await invoke(tool);
    } finally {
        active = false;
    }
    if (!result) throw new InvalidSelection();
    return result;
}
