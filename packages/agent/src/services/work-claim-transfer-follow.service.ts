import { Injectable, Logger, Optional } from '@nestjs/common';
import { getWorkCapabilities } from '@ever-works/contracts';
import { WorkInvitationRepository } from '../database/repositories/work-invitation.repository';
import { WorkRepository } from '../database/repositories/work.repository';
import {
    DomainEventPublisher,
    recordAfterWrite,
} from '../domain-events/domain-event-publisher.service';
import {
    INVITATION_ROLE_OWNER_CLAIM,
    WorkInvitationStatus,
    type RepoTransferRecord,
    type WorkInvitationTransferState,
} from '../entities/types';
import type { WorkInvitation } from '../entities/work-invitation.entity';
import type {
    RelatedRepositories,
    RepositoryRole,
    RepositoryTarget,
    SourceRepository,
    Work,
} from '../entities/work.entity';
import { GitFacadeService } from '../facades/git.facade';
import { transferStatusOf } from '../works/claim-repository-transfer';
import { GITHUB_REPOSITORY_ID } from '../works/website-repository-ownership';
import { retargetUrl } from './work-source-repository-refresh.service';

/**
 * Follow the repositories an owner-claim transferred, once the provider answers them at their
 * new home.
 *
 * The claim asks GitHub to transfer the Work's repositories to the claimant
 * (`ClaimController.attemptRepoTransfers`). GitHub answers 202 and the claimant accepts the
 * transfer later, on github.com, so the Work kept resolving its repositories under the previous
 * owner: GitHub redirects that name only until the previous owner creates a repository with
 * the same name, and from then on the Work writes into it.
 */

/** A repository's `owner/name`. */
export interface RepositoryName {
    readonly owner: string;
    readonly repo: string;
}

/** A repository the provider answers at its new home: the same id, under the claimant's login. */
export interface ConfirmedRepositoryMove {
    readonly from: RepositoryName;
    readonly to: RepositoryName;
}

/** The Work fields to write so it follows the moves; only the ones that change are present. */
export type ClaimTransferFollowPatch = Partial<
    Pick<Work, 'owner' | 'sourceRepository' | 'websiteRepositoryFullName'>
>;

const REPOSITORY_ROLES: readonly RepositoryRole[] = ['data', 'work', 'website'];

/**
 * Where the Work's repositories resolve once the moves are confirmed. A role that resolved to a
 * moved repository resolves to its new home; every other role resolves exactly where it did.
 *
 * The Work-level `owner` follows when it named the previous owner of a moved repository. A role
 * that resolved through it and did not move is then pinned where it lives, in
 * `sourceRepository.relatedRepositories`. A Work that records no `sourceRepository` has no
 * place for that pin, so `null`: following would move a repository that stayed.
 */
export function planClaimTransferFollow(
    work: Work,
    moves: readonly ConfirmedRepositoryMove[],
): ClaimTransferFollowPatch | null {
    const nextOwner = followedWorkOwner(work, moves);
    const source = work.sourceRepository ?? null;
    let related: RelatedRepositories | null = null;
    for (const role of rolesOf(work)) {
        const target = followedRole(work, role, moves, nextOwner);
        if (!target) {
            continue;
        }
        if (!source) {
            return null;
        }
        related = { ...source.relatedRepositories, ...related, [role]: target };
    }

    const patch: ClaimTransferFollowPatch = {};
    if (nextOwner) {
        patch.owner = nextOwner;
    }
    if (source) {
        const followed = followedSource(source, moves, related);
        if (followed) {
            patch.sourceRepository = followed;
        }
    }
    const websiteMove = findMoveByFullName(moves, work.websiteRepositoryFullName);
    if (websiteMove) {
        patch.websiteRepositoryFullName = fullNameOf(websiteMove.to);
    }
    return patch;
}

/**
 * The new Work-level owner, when the stored one is the previous owner of a repository one of
 * the Work's roles resolved to.
 */
function followedWorkOwner(
    work: Work,
    moves: readonly ConfirmedRepositoryMove[],
): string | undefined {
    const stored = (work.owner ?? '').trim();
    if (!stored) {
        return undefined;
    }
    for (const role of rolesOf(work)) {
        const move = findMove(moves, resolvedName(work, role));
        if (move && sameText(move.from.owner, stored)) {
            return move.to.owner;
        }
    }
    return undefined;
}

/** The roles this Work's kind provisions, and any other role its record names. */
function rolesOf(work: Work): RepositoryRole[] {
    const kindRoles = getWorkCapabilities(work.kind).repos;
    const recorded = work.sourceRepository?.relatedRepositories;
    return REPOSITORY_ROLES.filter((role) => kindRoles[role] || recorded?.[role]);
}

/**
 * The entry a role needs after the moves, or `null` when it resolves right without one: a
 * moved role with no entry whose new home is the new Work-level owner and the same name, or a
 * role that did not move and does not resolve through the Work-level owner that changes.
 */
function followedRole(
    work: Work,
    role: RepositoryRole,
    moves: readonly ConfirmedRepositoryMove[],
    nextOwner: string | undefined,
): RepositoryTarget | null {
    const entry = work.sourceRepository?.relatedRepositories?.[role];
    const resolved = resolvedName(work, role);
    const move = findMove(moves, resolved);
    if (move) {
        const recorded = !!entry;
        const atNextOwner = isUnderOwner(move.to, nextOwner, resolved.repo);
        if (!recorded && atNextOwner) {
            return null;
        }
        return { ...entry, owner: move.to.owner, repo: move.to.repo };
    }
    const resolvesThroughWorkOwner = !entry?.owner;
    if (nextOwner && resolvesThroughWorkOwner) {
        return { ...entry, owner: resolved.owner, repo: resolved.repo };
    }
    return null;
}

/** Whether `name` is `<owner>/<repo>`; never for an unknown owner. */
function isUnderOwner(name: RepositoryName, owner: string | undefined, repo: string): boolean {
    if (!owner) {
        return false;
    }
    return sameName(name, { owner, repo });
}

/** The record with every name that moved rewritten; `null` when none did. */
function followedSource(
    source: SourceRepository,
    moves: readonly ConfirmedRepositoryMove[],
    relatedRepositories: RelatedRepositories | null,
): SourceRepository | null {
    const next: SourceRepository = { ...source };
    let changed = false;
    if (relatedRepositories) {
        next.relatedRepositories = relatedRepositories;
        changed = true;
    }
    const move = findMove(moves, source);
    if (move) {
        next.owner = move.to.owner;
        next.repo = move.to.repo;
        next.url = retargetUrl(source.url, move.to.owner, move.to.repo);
        changed = true;
    }
    const auth = source.auth;
    if (auth?.mode === 'github_app_installation') {
        const authMove = findMoveByFullName(moves, auth.repoFullName);
        if (authMove) {
            next.auth = { ...auth, repoFullName: fullNameOf(authMove.to) };
            changed = true;
        }
    }
    if (!changed) {
        return null;
    }
    return next;
}

/** Where the role resolves now (`Work.getRelatedRepository`). */
function resolvedName(work: Work, role: RepositoryRole): RepositoryName {
    return { owner: work.getRepoOwner(role), repo: repoOf(work, role) };
}

function repoOf(work: Work, role: RepositoryRole): string {
    if (role === 'website') {
        return work.getWebsiteRepo();
    }
    if (role === 'work') {
        return work.getMainRepo();
    }
    return work.getDataRepo();
}

function findMove(
    moves: readonly ConfirmedRepositoryMove[],
    name: RepositoryName,
): ConfirmedRepositoryMove | undefined {
    return moves.find((move) => sameName(move.from, name));
}

function findMoveByFullName(
    moves: readonly ConfirmedRepositoryMove[],
    fullName: string | null | undefined,
): ConfirmedRepositoryMove | undefined {
    const trimmed = (fullName ?? '').trim();
    if (!trimmed) {
        return undefined;
    }
    return moves.find((move) => sameText(fullNameOf(move.from), trimmed));
}

function fullNameOf(name: RepositoryName): string {
    return `${name.owner}/${name.repo}`;
}

function sameName(a: RepositoryName, b: RepositoryName): boolean {
    return sameText(a.owner, b.owner) && sameText(a.repo, b.repo);
}

function sameText(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

/** How long one API process waits before asking the provider again about the same Work. */
export const CLAIM_TRANSFER_CHECK_INTERVAL_MS = 2 * 60 * 1000;

/** Past this many remembered Works, the ones whose wait is over are forgotten. */
const REMEMBERED_WORKS_LIMIT = 1000;

/** One owner-claim's transfers after a check: the moves confirmed and the state to store. */
interface CheckedClaim {
    readonly invitation: WorkInvitation;
    readonly moves: ConfirmedRepositoryMove[];
    readonly state: WorkInvitationTransferState;
}

/**
 * Asks the provider about the transfers an accepted owner-claim is still waiting for and points
 * the Work at each repository it answers at the claimant's account. Called when the Work page
 * loads (`WorkQueryService.getWork`).
 *
 * - The new home is read from the provider, never taken from the stored claim: the repository
 *   must answer the id this Work recorded for it, under the login the claim transferred to.
 * - It reads with the Work owner's own credential (no `workId`, so never the platform token),
 *   and only while that owner is the claimant: the previous owner's Work is never pointed at
 *   the claimant's account, and nobody gets access to anything.
 * - A transfer still waiting, failed or kept changes nothing. A check that fails is logged and
 *   asked again after {@link CLAIM_TRANSFER_CHECK_INTERVAL_MS}; it never fails the page.
 */
@Injectable()
export class WorkClaimTransferFollowService {
    private readonly logger = new Logger(WorkClaimTransferFollowService.name);
    private readonly nextCheckAt = new Map<string, number>();

    constructor(
        private readonly invitations: WorkInvitationRepository,
        private readonly works: WorkRepository,
        private readonly git: GitFacadeService,
        // `work.updated`: the integration DTO's `repoUrls` changed. Without it the move is
        // followed and logged only.
        @Optional() private readonly domainEvents?: DomainEventPublisher,
    ) {}

    /** Answers whether the Work now resolves a moved repository at its new home. */
    async followCompletedTransfers(work: Work, now: number = Date.now()): Promise<boolean> {
        if (!this.isDue(work.id, now)) {
            return false;
        }
        try {
            return await this.follow(work);
        } catch (error) {
            this.logger.warn(
                `Work ${work.id}: its claim transfers could not be checked (${errorDetail(error)}); asked again later.`,
            );
            return false;
        }
    }

    private isDue(workId: string, now: number): boolean {
        const next = this.nextCheckAt.get(workId);
        if (next !== undefined && next > now) {
            return false;
        }
        this.forgetElapsed(now);
        this.nextCheckAt.set(workId, now + CLAIM_TRANSFER_CHECK_INTERVAL_MS);
        return true;
    }

    private forgetElapsed(now: number): void {
        if (this.nextCheckAt.size < REMEMBERED_WORKS_LIMIT) {
            return;
        }
        for (const [workId, next] of this.nextCheckAt) {
            if (next <= now) {
                this.nextCheckAt.delete(workId);
            }
        }
    }

    private async follow(work: Work): Promise<boolean> {
        const invitations = await this.invitations.listForWork(work.id);
        const waiting = invitations.filter((invitation) => isWaitingClaim(invitation, work));
        const checked: CheckedClaim[] = [];
        for (const invitation of waiting) {
            checked.push(await this.checkClaim(work, invitation));
        }
        const confirmed = checked.filter((claim) => claim.moves.length > 0);
        if (confirmed.length === 0) {
            return false;
        }
        const changed = await this.applyMoves(
            work,
            confirmed.flatMap((claim) => claim.moves),
        );
        for (const claim of confirmed) {
            await this.invitations.updateTransferState(claim.invitation.id, claim.state);
        }
        return changed;
    }

    private async checkClaim(work: Work, invitation: WorkInvitation): Promise<CheckedClaim> {
        const login = claimantLogin(invitation);
        const state = invitation.transferState;
        const moves: ConfirmedRepositoryMove[] = [];
        const records: RepoTransferRecord[] = [];
        for (const record of state.repoTransfers ?? []) {
            const move = await this.confirmMove(work, record, login);
            if (!move) {
                records.push(record);
                continue;
            }
            moves.push(move);
            records.push({ ...record, status: 'completed' });
        }
        return {
            invitation,
            moves,
            state: { ...state, status: transferStatusOf(records), repoTransfers: records },
        };
    }

    /** The move, when the provider answers the recorded id under the claimant's login. */
    private async confirmMove(
        work: Work,
        record: RepoTransferRecord,
        login: string,
    ): Promise<ConfirmedRepositoryMove | null> {
        if (!isWaitingRecord(record)) {
            return null;
        }
        const recordedId = recordedRepositoryId(work, record);
        if (!recordedId) {
            return null;
        }
        const expected: RepositoryName = { owner: login, repo: record.repo };
        let identity: Awaited<ReturnType<GitFacadeService['getRepositoryIdentity']>>;
        try {
            identity = await this.git.getRepositoryIdentity(expected.owner, expected.repo, {
                providerId: work.gitProvider ?? 'github',
                userId: work.userId,
            });
        } catch (error) {
            this.logger.warn(
                `Work ${work.id}: ${fullNameOf(expected)} could not be read (${errorName(error)}); asked again later.`,
            );
            return null;
        }
        if (!identity) {
            return null;
        }
        const sameRepository = identity.id === recordedId;
        const atNewHome = sameText(identity.fullName, fullNameOf(expected));
        if (!sameRepository || !atNewHome) {
            return null;
        }
        const [owner, repo] = identity.fullName.split('/');
        return { from: { owner: record.owner, repo: record.repo }, to: { owner, repo } };
    }

    private async applyMoves(work: Work, moves: ConfirmedRepositoryMove[]): Promise<boolean> {
        const names = moves.map((move) => fullNameOf(move.to)).join(', ');
        const patch = planClaimTransferFollow(work, moves);
        if (!patch) {
            this.logger.warn(
                `Work ${work.id}: ${names} moved to the claimant, but the Work records no linked repository to keep the others where they are; it still resolves them under ${work.owner}.`,
            );
            return false;
        }
        if (Object.keys(patch).length === 0) {
            return false;
        }
        await this.works.update(work.id, patch);
        Object.assign(work, patch);
        await recordAfterWrite(
            this.domainEvents,
            (publisher, manager) =>
                publisher.changed(manager, 'work', work.id, 'work.updated', {
                    changedFields: ['repoUrls'],
                }),
            (message) => this.logger.warn(message),
            `work.updated for ${work.id}`,
        );
        this.logger.log(`Work ${work.id}: now follows its claim transfers to ${names}.`);
        return true;
    }
}

/** An accepted owner-claim of this Work, whose claimant owns it, with a transfer still waiting. */
function isWaitingClaim(invitation: WorkInvitation, work: Work): boolean {
    const isOwnerClaim = invitation.role === INVITATION_ROLE_OWNER_CLAIM;
    const accepted = invitation.status === WorkInvitationStatus.ACCEPTED;
    const claimantOwnsWork =
        !!invitation.acceptedByUserId && invitation.acceptedByUserId === work.userId;
    const hasLogin = claimantLogin(invitation) !== '';
    const waits = (invitation.transferState?.repoTransfers ?? []).some(isWaitingRecord);
    return isOwnerClaim && accepted && claimantOwnsWork && hasLogin && waits;
}

function isWaitingRecord(record: RepoTransferRecord): boolean {
    const waiting = record.status === 'pending_recipient_acceptance';
    const named = !!record.owner && !!record.repo;
    return waiting && named;
}

function claimantLogin(invitation: WorkInvitation): string {
    const login = invitation.metadata?.expectedProviderUsername;
    if (typeof login !== 'string') {
        return '';
    }
    return login.trim();
}

/**
 * The GitHub id this Work recorded for the repository the claim transferred: the linked
 * repository's (`sourceRepository.repositoryId`) or the website repository's it made.
 */
function recordedRepositoryId(work: Work, record: RepoTransferRecord): string | null {
    const fullName = `${record.owner}/${record.repo}`;
    const source = work.sourceRepository;
    const sourceNamesIt = !!source && sameText(`${source.owner}/${source.repo}`, fullName);
    const sourceId = (source?.repositoryId ?? '').trim();
    if (sourceNamesIt && GITHUB_REPOSITORY_ID.test(sourceId)) {
        return sourceId;
    }
    const websiteNamesIt = sameText((work.websiteRepositoryFullName ?? '').trim(), fullName);
    const websiteId = (work.websiteRepositoryId ?? '').trim();
    if (websiteNamesIt && GITHUB_REPOSITORY_ID.test(websiteId)) {
        return websiteId;
    }
    return null;
}

function errorName(error: unknown): string {
    if (error instanceof Error) {
        return error.name;
    }
    return 'unknown error';
}

/** An unexpected failure (the database, a malformed record) is logged with its message. */
function errorDetail(error: unknown): string {
    if (error instanceof Error) {
        return `${error.name}: ${error.message}`;
    }
    return 'unknown error';
}
