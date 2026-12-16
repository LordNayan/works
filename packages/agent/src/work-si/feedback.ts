import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { WorkSiFeedbackTicket, WorkSiReport } from '@ever-works/contracts';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { WorkSiFeedback } from '../entities/work-si-feedback.entity';
import { bad, record, signature, verified } from './evidence';

type Scope = { key: string; binding: string; release: string };
type Ticket = Omit<WorkSiFeedbackTicket, 'mac'>;
const lifetime = 5 * 60 * 1000;
const queueFor = ({ key, binding, release }: Scope) =>
    signature(key, ['feedback-queue-v1', binding, release]);

function material(scope: Scope, member: string, ticket: Ticket) {
    return [
        'feedback-ticket-v1',
        queueFor(scope),
        member,
        ticket.nonce,
        ticket.expiresAt,
        ticket.target,
        ticket.sources,
    ];
}

export function invite(
    scope: Scope,
    member: string,
    target: Ticket['target'],
    sources: string[],
): WorkSiFeedbackTicket {
    const ticket = { nonce: randomUUID(), expiresAt: Date.now() + lifetime, target, sources };
    return { ...ticket, mac: signature(scope.key, material(scope, member, ticket)) };
}

function validSources(input: unknown): input is string[] {
    return (
        Array.isArray(input) &&
        input.length <= 20 &&
        input.every((slug) => typeof slug === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(slug))
    );
}

function validateTicket(scope: Scope, member: string, input: unknown) {
    const { nonce, expiresAt, target, sources, mac } = record(input, [
        'nonce',
        'expiresAt',
        'target',
        'sources',
        'mac',
    ]);
    const now = Date.now();
    if (
        typeof nonce !== 'string' ||
        nonce.length !== 36 ||
        typeof expiresAt !== 'number' ||
        expiresAt <= now ||
        expiresAt > now + lifetime
    )
        throw bad();
    if ((target !== 'work' && target !== 'global') || !validSources(sources)) throw bad();
    const ticket: Ticket = { nonce, expiresAt, target, sources };
    if (!verified(scope.key, material(scope, member, ticket), mac)) throw bad();
    return {
        id: signature(scope.key, ['report-v1', mac]),
        target: ticket.target,
        sources: ticket.sources,
    };
}

export class FeedbackStore {
    constructor(private readonly db: DataSource) {}

    async submit(scope: Scope, member: string, input: unknown) {
        const { ticket, reason } = record(input, ['ticket', 'reason']);
        if (reason !== 'incorrect' && reason !== 'stale' && reason !== 'citation') throw bad();
        const report: WorkSiReport = { ...validateTicket(scope, member, ticket), reason };
        const queue = queueFor(scope);
        const repo = this.db.getRepository(WorkSiFeedback);
        const mac = signature(scope.key, ['feedback-row-v1', queue, report]);
        try {
            await repo.insert({
                queue,
                id: report.id,
                state: 'pending',
                report: JSON.stringify({ report, mac }),
            });
        } catch (error) {
            if (await repo.existsBy({ queue, id: report.id }))
                throw new ConflictException('Feedback already submitted.');
            throw error;
        }
        return { submitted: true };
    }

    async pending(scope: Scope) {
        const queue = queueFor(scope);
        const rows = await this.db.getRepository(WorkSiFeedback).find({
            where: { queue, state: 'pending' },
            order: { id: 'ASC' },
            take: 25,
        });
        return rows.map((row) => {
            const { report, mac } = JSON.parse(row.report) as { report: WorkSiReport; mac: string };
            if (
                row.id !== report.id ||
                !verified(scope.key, ['feedback-row-v1', queue, report], mac)
            )
                throw new ServiceUnavailableException('Invalid feedback receipt.');
            return report;
        });
    }

    async resolve(scope: Scope, input: unknown) {
        const { id, decision } = record(input, ['id', 'decision']);
        if (
            typeof id !== 'string' ||
            !/^[a-zA-Z0-9_-]{43}$/.test(id) ||
            (decision !== 'dismissed' && decision !== 'reviewed')
        )
            throw bad();
        const result = await this.db
            .getRepository(WorkSiFeedback)
            .update({ queue: queueFor(scope), id, state: 'pending' }, { state: decision });
        if (result.affected !== 1) throw new ConflictException('Report unavailable.');
        return { decision };
    }
}
