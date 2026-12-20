import { Injectable, Logger } from '@nestjs/common';
import { createHmac, randomUUID } from 'crypto';
import {
    SiteBuildSecretRecordRepository,
    type SiteBuildSecretPushStart,
} from '@ever-works/agent/database';
import { config } from '../../config/constants';
import { SiteBuildPush, type SiteBuildGitHub, type SiteBuildKnowledge } from './site-build-push';

/** Domain separation: no other use of `AUTH_SECRET` can produce this key. */
const KEY_LABEL = 'ever-works:site-build-secrets:v1';

export interface SiteBuildTarget {
    readonly owner: string;
    readonly repo: string;
    readonly workId: string;
    /** The repository's Actions public key id, read at the start of the deploy. */
    readonly publicKeyId: string;
}

/**
 * Runs one deploy's writes of Actions secrets and variables with what is known about the website repository, and
 * keeps the record of the secrets for the next deploy.
 *
 * The record only ever saves GitHub calls. When it cannot be read or written, when another deploy is writing to the
 * same repository, or when GitHub's lists cannot be read, the deploy writes everything, as it did before.
 */
@Injectable()
export class SiteBuildPushService {
    private readonly logger = new Logger(SiteBuildPushService.name);

    constructor(private readonly records: SiteBuildSecretRecordRepository) {}

    async run<T>(
        target: SiteBuildTarget,
        github: SiteBuildGitHub,
        write: (push: SiteBuildPush) => Promise<T>,
    ): Promise<T> {
        const name = `${target.owner}/${target.repo}`;
        const key = siteBuildSecretKey();
        const start = key ? await this.start(target, name) : null;
        // Read after the push is registered, so a deploy that ended just before is in the lists.
        const known =
            key && start && !start.contended ? await this.known(start, key, github) : null;
        const push = new SiteBuildPush(github, known);
        try {
            return await write(push);
        } finally {
            await push.settle();
            const { written, unchanged } = push.summary();
            this.logger.log(
                `Build secrets and variables of ${name}: ${written} written, ${unchanged} unchanged`,
            );
            if (start) await this.finish(start, push);
        }
    }

    private async start(
        target: SiteBuildTarget,
        name: string,
    ): Promise<SiteBuildSecretPushStart | null> {
        try {
            return await this.records.startPush({
                pushId: randomUUID(),
                repository: name.toLowerCase(),
                workId: target.workId,
                publicKeyId: target.publicKeyId,
            });
        } catch (error: unknown) {
            this.logger.warn(
                `Could not read what was last written to ${name}; writing every build secret: ${messageOf(error)}`,
            );
            return null;
        }
    }

    private async finish(start: SiteBuildSecretPushStart, push: SiteBuildPush): Promise<void> {
        try {
            await this.records.finishPush(start, push.record());
        } catch (error: unknown) {
            this.logger.warn(
                `Could not record the build secrets written to ${start.repository}; the next deploy writes them all: ${messageOf(error)}`,
            );
        }
    }

    private async known(
        start: SiteBuildSecretPushStart,
        key: Buffer,
        github: SiteBuildGitHub,
    ): Promise<SiteBuildKnowledge> {
        const [secrets, variables] = await Promise.all([
            this.list(start.repository, 'secrets', () => github.listSecrets()),
            this.list(start.repository, 'variables', () => github.listVariables()),
        ]);
        return {
            repository: start.repository,
            key,
            recorded: start.secrets,
            secretTimes: secrets && new Map(secrets.map((s) => [s.name, s.updatedAt])),
            variables: variables && new Map(variables.map((v) => [v.name, v.value])),
        };
    }

    private async list<T>(
        repository: string,
        what: string,
        read: () => Promise<ReadonlyArray<T>>,
    ): Promise<ReadonlyArray<T> | null> {
        try {
            const items: unknown = await read();
            if (Array.isArray(items)) return items;
            // A lazily loaded plugin answers `undefined` for a method its version does not have.
            throw new Error('the loaded GitHub plugin cannot list them (older version)');
        } catch (error: unknown) {
            this.logger.warn(
                `Could not list the Actions ${what} of ${repository}; writing them all: ${messageOf(error)}`,
            );
            return null;
        }
    }
}

/**
 * The key of the recorded hashes, from the API's `AUTH_SECRET`. `null` when that is missing or too short (tests, a
 * misconfigured dev API): nothing is recorded then, never an unkeyed hash. A changed `AUTH_SECRET` makes every hash
 * differ, so each site's next deploy writes all its secrets once.
 */
export function siteBuildSecretKey(): Buffer | null {
    let secret: string;
    try {
        secret = config.auth.secret();
    } catch {
        return null;
    }
    return createHmac('sha256', secret).update(KEY_LABEL).digest();
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
