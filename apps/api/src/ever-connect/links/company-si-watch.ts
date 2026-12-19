import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { CatalogLease, CatalogTracker, CompanyCatalog } from './company-si-feed';

const TABLE = 'company_si_catalog_watches';
const stamp = (value: number) => String(value).padStart(16, '0');
export const CHECK_MS = 5000;
const CLAIM_MS = 30000;
type State = 'watching' | 'revoking' | 'withdrawn';
type Row = CatalogLease & { expires: string; due: string; claim: string; status: State };
const expires = (lease: CatalogLease) =>
    stamp((Math.floor(Number(lease.revision) / 1000) + 3600) * 1000);
const refused = () => new ConflictException('Review the catalog item and its audience again.');

/** Persist one watch per signed approval. Only a null delivery can leave this worker. */
export class CompanySiWatch {
    constructor(
        private readonly db: DataSource,
        private readonly open: (lease: CatalogLease) => ReturnType<CompanyCatalog['monitored']>,
        private readonly clock: () => number = Date.now,
    ) {}

    private rows() {
        return this.db.createQueryBuilder().select('w.*').from(TABLE, 'w');
    }

    tracker(actor: string): CatalogTracker {
        return { actor, register: (lease) => this.register(lease) };
    }

    private async register(lease: CatalogLease) {
        const row: Row = {
            ...lease,
            status: 'watching',
            claim: '',
            expires: expires(lease),
            due: stamp(this.clock() + CHECK_MS),
        };
        await this.db.createQueryBuilder().insert().into(TABLE).values(row).orIgnore().execute();
        const saved = await this.rows().where('w.id = :id', { id: row.id }).getRawOne<Row>();
        if (
            !saved ||
            saved.status !== 'watching' ||
            saved.expires !== row.expires ||
            saved.actor !== row.actor ||
            saved.subject !== row.subject ||
            saved.fingerprint !== row.fingerprint ||
            saved.revision !== row.revision
        )
            throw refused();
        return async () => {
            await this.db
                .createQueryBuilder()
                .update(TABLE)
                .set({ status: 'revoking', claim: '', due: stamp(this.clock()) })
                .where("id = :id AND status = 'watching'", { id: row.id })
                .execute();
        };
    }

    private async check(row: Row): Promise<'pending' | 'withdrawn' | undefined> {
        const now = this.clock();
        if (!isLiveWatch(row, now)) return;
        const claim = randomUUID();
        const claimed = await this.db
            .createQueryBuilder()
            .update(TABLE)
            .set({ claim, due: stamp(now + CLAIM_MS) })
            .where('id = :id AND due = :due AND claim = :claim AND status = :status', {
                id: row.id,
                due: row.due,
                claim: row.claim,
                status: row.status,
            })
            .execute();
        if (claimed.affected !== 1) return;
        let status = row.status;
        const save = async (next: State, due: string) => {
            const updated = await this.db
                .createQueryBuilder()
                .update(TABLE)
                .set({ status: next, due })
                .where('id = :id AND claim = :claim AND status = :status', {
                    id: row.id,
                    claim,
                    status,
                })
                .execute();
            if (updated.affected !== 1) return false;
            status = next;
            return true;
        };
        try {
            const monitor = this.open(row);
            if (status === 'watching') {
                if (await monitor.current().catch(() => false)) return;
                // Commit denial before sending. A restored source must never undo a pending withdrawal.
                if (!(await save('revoking', stamp(this.clock() + CLAIM_MS)))) return;
            }
            await monitor.withdraw();
            if (await save('withdrawn', row.expires)) return 'withdrawn';
        } catch {
            // A changed route cannot receive anything. Retry only against the original signed binding.
            if (status === 'watching') await save('revoking', stamp(this.clock() + CLAIM_MS));
            return 'pending';
        } finally {
            if (status !== 'withdrawn') await save(status, stamp(this.clock() + CHECK_MS));
        }
    }

    async sweep() {
        const now = stamp(this.clock());
        await this.db
            .createQueryBuilder()
            .delete()
            .from(TABLE)
            .where('expires <= :now', { now })
            .execute();
        const rows = await this.rows()
            .where('w.due <= :now AND w.expires > :now', { now })
            .andWhere("w.status IN ('watching', 'revoking')")
            .orderBy('w.due', 'ASC')
            .addOrderBy('w.id', 'ASC')
            .limit(32)
            .getRawMany<Row>();
        const summary = { pending: 0, withdrawn: 0 };
        for (let i = 0; i < rows.length; i += 4) {
            const results = await Promise.all(rows.slice(i, i + 4).map((row) => this.check(row)));
            for (const result of results) if (result) summary[result]++;
        }
        return summary;
    }
}

function isLiveWatch(row: Row, now: number) {
    return row.expires > stamp(now) && row.expires === expires(row);
}
