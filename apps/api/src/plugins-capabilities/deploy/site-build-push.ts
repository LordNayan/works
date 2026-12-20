import { createHmac } from 'crypto';
import type { SiteBuildSecretWrite } from '@ever-works/agent/entities';

/**
 * How far GitHub's `updated_at` of a secret may lie from the `Date` header of the answer to its write: both are
 * GitHub's clocks, in whole seconds.
 */
const GITHUB_CLOCK_SLACK_MS = 2_000;
/** A write that took longer (a rate limit, retries) says too little about when GitHub stored it. */
const MAX_WRITE_MS = 60_000;

/** The website repository's Actions secrets and variables, with the repository and the token already chosen. */
export interface SiteBuildGitHub {
    listSecrets(): Promise<ReadonlyArray<{ name: string; updatedAt: string }>>;
    listVariables(): Promise<ReadonlyArray<{ name: string; value: string }>>;
    /** `respondedAt`: GitHub's clock when it answered; absent from an older GitHub plugin. */
    setSecret(name: string, value: string): Promise<{ respondedAt?: string | null } | undefined>;
    /** `true` when the secret was deleted, `false` when the repository had none by that name. */
    deleteSecret(name: string): Promise<boolean>;
    setVariable(name: string, value: string, exists?: boolean): Promise<void>;
    /** `true` when the variable was deleted, `false` when the repository had none by that name. */
    deleteVariable(name: string): Promise<boolean>;
}

/** What a push may rely on. Without it (`SiteBuildPush` gets none) every secret and variable is written. */
export interface SiteBuildKnowledge {
    /** `owner/repository`, lower case: part of every hash. */
    readonly repository: string;
    readonly key: Buffer;
    /** What the platform last wrote, per secret name. */
    readonly recorded: Readonly<Record<string, SiteBuildSecretWrite>>;
    /** Secret name -> GitHub's `updated_at`; `null` when the list could not be read. */
    readonly secretTimes: ReadonlyMap<string, string> | null;
    /** Variable name -> value; `null` when the list could not be read. */
    readonly variables: ReadonlyMap<string, string> | null;
}

/**
 * One deploy's writes to its website repository's Actions secrets and variables. It leaves out a write GitHub does
 * not need, and only when that is certain:
 *
 * - a secret, when the platform's last write of it had this value, GitHub still has it, and GitHub says it has not
 *   been set since;
 * - a variable, when GitHub lists it with this value;
 * - a delete, when GitHub lists no such secret or variable.
 *
 * Anything else is written, as every deploy did before.
 */
export class SiteBuildPush {
    /** What GitHub holds now, as this push checked or wrote it. */
    private readonly settled = new Map<string, SiteBuildSecretWrite>();
    /** Names this push wrote or deleted: the lists read at its start no longer describe them. */
    private readonly touchedSecrets = new Set<string>();
    private readonly touchedVariables = new Set<string>();
    private readonly writing = new Set<string>();
    /** Written twice at the same time: which value GitHub kept is not known. */
    private readonly unsure = new Set<string>();
    private readonly running = new Set<Promise<unknown>>();
    private readonly counts = { written: 0, unchanged: 0 };

    constructor(
        private readonly github: SiteBuildGitHub,
        private readonly known: SiteBuildKnowledge | null = null,
    ) {}

    /** `always`: the value is made for this deploy (a short-lived token, a random secret), so it is never compared. */
    async setSecret(
        name: string,
        value: string,
        options: { always?: boolean } = {},
    ): Promise<void> {
        const hash = options.always ? null : this.hashOf(name, value);
        const unchanged = hash ? this.unchangedWrite(name, hash) : null;
        if (unchanged) {
            this.settled.set(name, unchanged);
            this.counts.unchanged++;
            return;
        }
        await this.track(this.writeSecret(name, value, hash));
    }

    async deleteSecret(name: string): Promise<boolean> {
        if (this.lacksSecret(name)) return false;
        this.touchedSecrets.add(name);
        this.settled.delete(name);
        return this.track(this.github.deleteSecret(name));
    }

    /** Whether GitHub listed no such secret when this push started and the push has not touched it. */
    lacksSecret(name: string): boolean {
        const times = this.known?.secretTimes;
        return !!times && !times.has(name) && !this.touchedSecrets.has(name);
    }

    async setVariable(name: string, value: string): Promise<void> {
        const listed = this.listedVariables(name);
        if (listed?.get(name) === value) {
            this.counts.unchanged++;
            return;
        }
        this.touchedVariables.add(name);
        await this.track(this.github.setVariable(name, value, listed?.has(name)));
        this.counts.written++;
    }

    async deleteVariable(name: string): Promise<boolean> {
        const listed = this.listedVariables(name);
        if (listed && !listed.has(name)) return false;
        this.touchedVariables.add(name);
        return this.track(this.github.deleteVariable(name));
    }

    /**
     * Wait for every write to end, the ones a failed step left running included: one that lands after the push is
     * recorded would make the record wrong.
     */
    async settle(): Promise<void> {
        while (this.running.size > 0) {
            await Promise.allSettled([...this.running]);
        }
    }

    /** The secrets GitHub is known to hold, for the next deploy to compare with. */
    record(): Record<string, SiteBuildSecretWrite> {
        return Object.fromEntries(this.settled);
    }

    summary(): { written: number; unchanged: number } {
        return { ...this.counts };
    }

    private async writeSecret(name: string, value: string, hash: string | null): Promise<void> {
        if (this.writing.has(name)) this.unsure.add(name);
        this.touchedSecrets.add(name);
        this.settled.delete(name);
        this.writing.add(name);
        const startedAt = performance.now();
        try {
            const answer = await this.github.setSecret(name, value);
            this.counts.written++;
            const window = writeWindow(answer?.respondedAt, performance.now() - startedAt);
            if (hash && window && !this.unsure.has(name)) {
                this.settled.set(name, { hash, ...window });
            }
        } finally {
            this.writing.delete(name);
        }
    }

    /** The platform's last write of this secret, when GitHub certainly still holds it and it has this hash. */
    private unchangedWrite(name: string, hash: string): SiteBuildSecretWrite | null {
        if (this.settled.has(name) || this.touchedSecrets.has(name)) {
            const settled = this.settled.get(name);
            return settled?.hash === hash ? settled : null;
        }
        const recorded = this.known?.recorded[name];
        const updatedAt = this.known?.secretTimes?.get(name);
        if (!recorded || !updatedAt || recorded.hash !== hash) return null;

        const changedAt = Date.parse(updatedAt);
        const sinceWrite = changedAt >= Date.parse(recorded.from);
        const notAfterWrite = changedAt <= Date.parse(recorded.to);
        if (!sinceWrite || !notAfterWrite) return null;
        return { hash, from: updatedAt, to: updatedAt };
    }

    private listedVariables(name: string): ReadonlyMap<string, string> | null {
        if (this.touchedVariables.has(name)) return null;
        return this.known?.variables ?? null;
    }

    private hashOf(name: string, value: string): string | null {
        if (!this.known) return null;
        return createHmac('sha256', this.known.key)
            .update(JSON.stringify([this.known.repository, name, value]))
            .digest('hex');
    }

    private track<T>(write: Promise<T>): Promise<T> {
        this.running.add(write);
        const ended = () => this.running.delete(write);
        write.then(ended, ended);
        return write;
    }
}

/** Between when GitHub stored a write, by its own clock; `null` when that cannot be told closely. */
function writeWindow(
    respondedAt: string | null | undefined,
    tookMs: number,
): { from: string; to: string } | null {
    const answeredAt = Date.parse(respondedAt ?? '');
    if (Number.isNaN(answeredAt) || tookMs > MAX_WRITE_MS) return null;
    return {
        from: new Date(answeredAt - tookMs - GITHUB_CLOCK_SLACK_MS).toISOString(),
        to: new Date(answeredAt + GITHUB_CLOCK_SLACK_MS).toISOString(),
    };
}
