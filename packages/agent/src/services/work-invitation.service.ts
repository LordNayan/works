import { randomBytes, createHash, timingSafeEqual } from 'crypto';
import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { WorkInvitationRepository } from '../database/repositories/work-invitation.repository';
import { WorkRepository } from '../database/repositories/work.repository';
import { WorkMemberRepository } from '../database/repositories/work-member.repository';
import type { OwnershipStamp } from '../database/ownership-scope';
import { DomainEventPublisher } from '../domain-events/domain-event-publisher.service';
import { WorkInvitation } from '../entities/work-invitation.entity';
import type { Work } from '../entities/work.entity';
import { WorkOwnershipService } from './work-ownership.service';
import {
    ALL_INVITATION_ROLES,
    INVITATION_ROLE_OWNER_CLAIM,
    InvitationRole,
    WorkInvitationStatus,
    WorkInvitationTransferState,
    WorkMemberRole,
} from '../entities/types';
import { WorkInvitationMetadata } from '../entities/work-invitation.entity';
export type IssuedInvitation = {
    invitation: WorkInvitation;
    /** Raw token, returned ONCE — only the hash is persisted. */
    token: string;
};

export type CreateInvitationInput = {
    workId: string;
    invitedById: string;
    role: InvitationRole;
    email?: string | null;
    expiresInDays?: number;
    metadata?: WorkInvitationMetadata | null;
};

export type OwnerClaimClaimant = {
    id: string;
    /** `users.tenantId`: the personal workspace a personal Work moves into. */
    tenantId?: string | null;
};

export type AcceptOwnerClaimInput = {
    invitation: WorkInvitation;
    /**
     * The Work as the caller read it before the claim. Its owner, Tenant and Organization are
     * what the hand-over compares against, so a Work that moved in between is never handed away.
     */
    work: Work;
    claimant: OwnerClaimClaimant;
};

export type AcceptOwnerClaimResult = {
    /** `false` when the claimant already owned the Work: only the invitation was consumed. */
    ownerChanged: boolean;
    previousOwnerId: string;
};

type MemberEventType = 'work.member.added' | 'work.member.updated' | 'work.member.removed';

type MemberEventData = { workId: string; userId: string; role: string; deleted?: true };

const DEFAULT_EXPIRES_IN_DAYS = 30;
const MAX_EXPIRES_IN_DAYS = 90;
const TOKEN_BYTES = 32;

/**
 * Issuance and consumption of WorkInvitation tokens (member adds + the
 * `owner-claim` flow for transferred works).
 *
 * Security model:
 *  - Token is `randomBytes(32).toString('hex')` — 256 bits of entropy.
 *  - **Token is returned to the issuer ONCE** (in `IssuedInvitation.token`)
 *    and never persisted. Only `sha256(token)` lives in the DB. A lost
 *    token can't be recovered — the issuer must revoke + re-issue.
 *  - {@link verifyToken} compares hashes with `timingSafeEqual` so the
 *    DB lookup path is constant-time. The route handler uses the same
 *    primitive transitively through `findConsumable`.
 *  - Expiry is bounded — `expiresInDays` is clamped to
 *    `[1, MAX_EXPIRES_IN_DAYS=90]` so a misconfigured request can't
 *    issue a year-long claim link by accident.
 *
 * Consumption order in `findConsumable`: not-found → revoked →
 * already-accepted → expired → returns invitation. The order is the
 * caller-facing precedence; an expired invitation surfaces as
 * `invitation_expired` rather than the generic not-found, so the UI
 * can show a specific "expired, ask for a new one" message.
 *
 * `tryAccept` is atomic at the repo layer (transitions
 * PENDING → ACCEPTED only when current row is still PENDING), so two
 * concurrent claims of the same token resolve with exactly one
 * winner; the loser sees `invitation_state_changed`.
 */
@Injectable()
export class WorkInvitationService {
    constructor(
        private readonly invitations: WorkInvitationRepository,
        private readonly ownership: WorkOwnershipService,
        // Owner-claim hand-over (work-members spec §5.1). Appended LAST and @Optional, so a
        // graph that only issues and revokes invitations keeps working unchanged.
        @Optional() private readonly works?: WorkRepository,
        @Optional() private readonly members?: WorkMemberRepository,
        @Optional() private readonly domainEvents?: DomainEventPublisher,
    ) {}

    async issue(input: CreateInvitationInput): Promise<IssuedInvitation> {
        this.assertRole(input.role);
        const expiresInDays = this.normaliseExpiry(input.expiresInDays);

        if (input.role === INVITATION_ROLE_OWNER_CLAIM) {
            const username = input.metadata?.expectedProviderUsername;
            if (!username || typeof username !== 'string' || username.trim() === '') {
                throw new BadRequestException(
                    'owner-claim invitations require metadata.expectedProviderUsername',
                );
            }
        }

        const token = this.generateToken();
        const tokenHash = this.hashToken(token);
        const tokenExpiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

        const invitation = await this.invitations.create({
            workId: input.workId,
            invitedById: input.invitedById,
            role: input.role,
            email: input.email ?? null,
            tokenHash,
            tokenExpiresAt,
            status: WorkInvitationStatus.PENDING,
            metadata: input.metadata ?? null,
            transferState:
                input.role === INVITATION_ROLE_OWNER_CLAIM ? { status: 'not_required' } : null,
        });

        return { invitation, token };
    }

    async listPending(workId: string): Promise<WorkInvitation[]> {
        return this.invitations.listPendingForWork(workId);
    }

    async revoke(invitationId: string, actorUserId: string): Promise<void> {
        const invitation = await this.invitations.findById(invitationId);
        if (!invitation) {
            throw new NotFoundException('invitation_not_found');
        }
        if (invitation.status !== WorkInvitationStatus.PENDING) {
            throw new BadRequestException('invitation_not_pending');
        }
        // Defense-in-depth: only a manager (or higher) on the underlying work
        // may revoke a pending invitation. ensureCanManageMembers throws an
        // existence-leak-safe error for non-managers, so a foreign actor can't
        // probe or cancel another work's invitations even if the caller forgets
        // its own check.
        await this.ownership.ensureCanManageMembers(invitation.workId, actorUserId);
        const ok = await this.invitations.markRevoked(invitationId);
        if (!ok) {
            throw new BadRequestException('invitation_state_changed');
        }
    }

    async findConsumable(token: string): Promise<WorkInvitation> {
        if (!token || typeof token !== 'string') {
            throw new BadRequestException('invalid_token');
        }
        const invitation = await this.invitations.findByTokenHash(this.hashToken(token));
        if (!invitation) {
            throw new NotFoundException('invitation_not_found');
        }
        if (invitation.status === WorkInvitationStatus.REVOKED) {
            throw new ForbiddenException('invitation_revoked');
        }
        if (invitation.status === WorkInvitationStatus.ACCEPTED) {
            throw new BadRequestException('invitation_already_accepted');
        }
        if (invitation.isExpired()) {
            await this.invitations.expireBefore(new Date()).catch(() => 0);
            throw new BadRequestException('invitation_expired');
        }
        return invitation;
    }

    async tryAccept(invitationId: string, acceptedByUserId: string): Promise<boolean> {
        return this.invitations.tryMarkAccepted(invitationId, acceptedByUserId, new Date());
    }

    /**
     * Accept an `owner-claim` invitation (work-members spec FR-3, §5.1): consume it and make the
     * claimant the Work's owner, in one transaction, so a failure leaves nothing half-done.
     *
     * - The Work must still be owned by the account that issued the invitation, and still be in
     *   the workspace it was read in (`WorkRepository.casOwner`). Otherwise nothing changes and
     *   the claim is refused with `invitation_state_changed`, like a lost consume.
     * - An Organization's Work can only go to an account of that Organization's Tenant
     *   ({@link canTakeOrganizationWork}); it keeps its workspace. Any other claimant is refused
     *   before anything changes.
     * - A personal Work moves into the claimant's personal workspace, the way an owner's Works
     *   follow them into a new Tenant (`OrganizationService.createOrganization`).
     * - The previous owner stays on the Work as a `manager`: nothing is taken from them without
     *   their say, and the new owner can remove them like any member.
     * - The owner is implicit and never listed (FR-2), so the claimant's own member row goes.
     * - A Work that records no repository owner keeps the one it resolved to, the previous
     *   owner's username (`Work.getRepoOwner` falls back to the owner's): its repositories do
     *   not move with the owner.
     *
     * A claimant who already owns the Work only consumes the invitation, as before.
     */
    async acceptOwnerClaim(input: AcceptOwnerClaimInput): Promise<AcceptOwnerClaimResult> {
        const { invitation, work, claimant } = input;
        const previousOwnerId = work.userId;
        if (previousOwnerId !== invitation.invitedById) {
            throw new BadRequestException('invitation_state_changed');
        }

        const claimantOwnsWork = claimant.id === previousOwnerId;
        if (claimantOwnsWork) {
            const consumed = await this.tryAccept(invitation.id, claimant.id);
            if (!consumed) {
                throw new BadRequestException('invitation_state_changed');
            }
            return { ownerChanged: false, previousOwnerId };
        }

        if (!canTakeOrganizationWork(work, claimant)) {
            throw new ForbiddenException('owner_claim_outside_organization');
        }

        const works = this.requireWorks();
        const members = this.requireMembers();
        const stamp = ownerClaimStamp(work, claimant);
        const next: { userId: string; tenantId?: string | null; owner?: string } = {
            userId: claimant.id,
        };
        if (!work.organizationId) {
            next.tenantId = stamp.tenantId;
        }
        const repositoryOwner = repositoryOwnerToKeep(work);
        if (repositoryOwner) {
            next.owner = repositoryOwner;
        }

        await this.inTransaction(async (manager) => {
            const consumed = await this.invitations.tryMarkAccepted(
                invitation.id,
                claimant.id,
                new Date(),
                manager,
            );
            if (!consumed) {
                throw new BadRequestException('invitation_state_changed');
            }

            const moved = await works.casOwner(
                work.id,
                {
                    userId: previousOwnerId,
                    tenantId: work.tenantId ?? null,
                    organizationId: work.organizationId ?? null,
                },
                next,
                manager,
            );
            if (!moved) {
                throw new BadRequestException('invitation_state_changed');
            }

            const claimantRow = await members.findMember(work.id, claimant.id, manager);
            if (claimantRow) {
                await members.removeMember(work.id, claimant.id, manager);
                await this.recordMemberEvent(manager, work.id, 'work.member.removed', {
                    workId: work.id,
                    userId: claimant.id,
                    role: claimantRow.role,
                    deleted: true,
                });
            }

            await this.keepAsManager(manager, members, work.id, previousOwnerId, stamp);

            // Last, so its snapshot carries the new owner and the final roster.
            await this.domainEvents?.changed(manager, 'work', work.id, 'work.updated', {
                changedFields: ['owner', 'members'],
                previous: { owner: { type: 'user', id: previousOwnerId } },
            });
        });

        return { ownerChanged: true, previousOwnerId };
    }

    async setTransferState(
        invitationId: string,
        transferState: WorkInvitationTransferState,
    ): Promise<void> {
        await this.invitations.updateTransferState(invitationId, transferState);
    }

    async sweepExpired(now: Date = new Date()): Promise<number> {
        return this.invitations.expireBefore(now);
    }

    verifyToken(token: string, tokenHash: string): boolean {
        const expected = this.hashToken(token);
        if (expected.length !== tokenHash.length) return false;
        return timingSafeEqual(Buffer.from(expected), Buffer.from(tokenHash));
    }

    /**
     * The previous owner becomes a `manager`. A member row they somehow already hold is raised
     * to `manager`, never lowered.
     */
    private async keepAsManager(
        manager: EntityManager,
        members: WorkMemberRepository,
        workId: string,
        userId: string,
        stamp: OwnershipStamp,
    ): Promise<void> {
        const existing = await members.findMember(workId, userId, manager);
        if (!existing) {
            await members.addMember(workId, userId, WorkMemberRole.MANAGER, undefined, {
                manager,
                stamp,
            });
            await this.recordMemberEvent(manager, workId, 'work.member.added', {
                workId,
                userId,
                role: WorkMemberRole.MANAGER,
            });
            return;
        }
        if (existing.hasRoleOrHigher(WorkMemberRole.MANAGER)) {
            return;
        }
        await members.updateRole(workId, userId, WorkMemberRole.MANAGER, manager);
        await this.recordMemberEvent(
            manager,
            workId,
            'work.member.updated',
            { workId, userId, role: WorkMemberRole.MANAGER },
            { role: existing.role },
        );
    }

    private async recordMemberEvent(
        manager: EntityManager,
        workId: string,
        type: MemberEventType,
        data: MemberEventData,
        previous?: Record<string, unknown>,
    ): Promise<void> {
        await this.domainEvents?.child(manager, 'work', workId, type, data, {
            changedFields: ['members'],
            previous,
        });
    }

    /** The hand-over and its events commit together; queued on single-connection drivers. */
    private inTransaction<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
        if (this.domainEvents) {
            return this.domainEvents.transaction(fn);
        }
        return this.requireWorks().withTransaction(fn);
    }

    private requireWorks(): WorkRepository {
        if (!this.works) {
            throw new Error('WorkInvitationService: WorkRepository is not wired in this context');
        }
        return this.works;
    }

    private requireMembers(): WorkMemberRepository {
        if (!this.members) {
            throw new Error(
                'WorkInvitationService: WorkMemberRepository is not wired in this context',
            );
        }
        return this.members;
    }

    private assertRole(role: InvitationRole): void {
        if (!ALL_INVITATION_ROLES.includes(role)) {
            throw new BadRequestException(`invalid_role:${role}`);
        }
    }

    private normaliseExpiry(requested: number | undefined): number {
        if (requested === undefined) return DEFAULT_EXPIRES_IN_DAYS;
        if (!Number.isInteger(requested) || requested < 1) {
            throw new BadRequestException('expiresInDays must be a positive integer');
        }
        if (requested > MAX_EXPIRES_IN_DAYS) {
            throw new BadRequestException(`expiresInDays cannot exceed ${MAX_EXPIRES_IN_DAYS}`);
        }
        return requested;
    }

    private generateToken(): string {
        return randomBytes(TOKEN_BYTES).toString('hex');
    }

    private hashToken(token: string): string {
        return createHash('sha256').update(token).digest('hex');
    }
}

/**
 * An Organization's Work can only go to an account of that Organization's Tenant: every account
 * of a Tenant may open its Organizations (`SessionScopeGuard`), so the Work stays where its
 * Organization can reach it. Handed to anyone else, it would sit in an Organization its new owner
 * cannot open, its Organization's knowledge would reach an outsider, or it would leave the
 * Organization without the Organization deciding. A personal Work can go to anyone.
 */
export function canTakeOrganizationWork(work: Work, claimant: OwnerClaimClaimant): boolean {
    if (!work.organizationId) {
        return true;
    }
    const claimantTenantId = claimant.tenantId ?? null;
    if (claimantTenantId === null) {
        return false;
    }
    return claimantTenantId === (work.tenantId ?? null);
}

/** The workspace the Work and its new member row carry once the claim is accepted. */
function ownerClaimStamp(work: Work, claimant: OwnerClaimClaimant): OwnershipStamp {
    if (work.organizationId) {
        return { tenantId: work.tenantId ?? null, organizationId: work.organizationId };
    }
    return { tenantId: claimant.tenantId ?? null, organizationId: null };
}

/**
 * The repository owner to write on a Work that records none: the previous owner's username,
 * which is what `Work.getRepoOwner` resolved to. `undefined` when the Work records one already.
 */
function repositoryOwnerToKeep(work: Work): string | undefined {
    if (work.owner) {
        return undefined;
    }
    const username = work.user?.username;
    if (!username) {
        return undefined;
    }
    return username;
}
