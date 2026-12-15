import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { CompanyIdentity } from './company-si.client';

type Receipt = { run: string; expiresAt: number; digest: string; proof: string };
const lifetime = 300000;
const absent = () => new NotFoundException('The organization answer is no longer available.');
const checksum = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Short-lived proof for checking an existing answer. Never permits generation or returns old content. */
export class CompanyReplyReceipt {
    constructor(
        private readonly identity: CompanyIdentity,
        private readonly key: string,
    ) {}

    private sign(run: string, expiresAt: number, digest: string) {
        return createHmac('sha256', this.key)
            .update(
                JSON.stringify(['company-si:display:v1', this.identity, run, expiresAt, digest]),
            )
            .digest('hex');
    }

    issue(run: string, reply: unknown) {
        const expiresAt = Date.now() + lifetime;
        const digest = checksum(reply);
        return { run, expiresAt, digest, proof: this.sign(run, expiresAt, digest) };
    }

    read(input: unknown) {
        if (!input || typeof input !== 'object' || Object.keys(input).length !== 4)
            throw new BadRequestException('Invalid answer receipt.');
        const { run, expiresAt, digest, proof } = input as Receipt;
        if (
            typeof run !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,160}$/.test(run) ||
            !Number.isSafeInteger(expiresAt)
        )
            throw absent();
        if (![proof, digest].every((x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)))
            throw absent();
        const expected = this.sign(run, expiresAt, digest);
        if (expiresAt <= Date.now() || !timingSafeEqual(Buffer.from(proof), Buffer.from(expected)))
            throw absent();
        return { run, expiresAt, digest, proof };
    }

    confirm(receipt: Receipt, reply: unknown) {
        if (receipt.expiresAt <= Date.now() || receipt.digest !== checksum(reply)) throw absent();
        return { current: true };
    }
}
