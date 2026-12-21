import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    HttpCode,
    HttpStatus,
    Logger,
    Post,
    Query,
    UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { WorkInvitationService } from '@ever-works/agent/services';
import {
    AuthAccountRepository,
    WorkMemberRepository,
    WorkRepository,
} from '@ever-works/agent/database';
import {
    ActivityActionType,
    ActivityStatus,
    INVITATION_ROLE_OWNER_CLAIM,
    RepoTransferRecord,
    User,
    Work,
    WorkInvitation,
    WorkInvitationTransferState,
    WorkMemberRole,
} from '@ever-works/agent/entities';
import { ActivityLogService } from '@ever-works/agent/activity-log';
import { GitFacadeService } from '@ever-works/agent/facades';
import {
    CLAIM_KEPT_REPOSITORY_REASONS,
    planClaimRepositoryTransfers,
} from '@ever-works/agent/onboarding';
import { Public } from '../auth/decorators/public.decorator';
import { AuthService, AuthSessionGuard, CurrentUser } from '../auth';
import { AuthenticatedUser } from '@src/auth/types/auth.types';
import { ClaimAcceptDto, ClaimAcceptResponseDto, ClaimPreviewResponseDto } from './dto/claim.dto';

@ApiTags('Claim')
@Controller('api/claim')
export class ClaimController {
    private readonly logger = new Logger(ClaimController.name);

    constructor(
        private readonly invitations: WorkInvitationService,
        private readonly workRepository: WorkRepository,
        private readonly memberRepository: WorkMemberRepository,
        private readonly authAccountRepository: AuthAccountRepository,
        private readonly authService: AuthService,
        private readonly gitFacade: GitFacadeService,
        private readonly activityLogService: ActivityLogService,
    ) {}

    // M-18: per-IP throttle on the public claim-preview path. Previously 30/min
    // — tightened to 10/min so brute-forcing a leaked-but-truncated token
    // becomes infeasible. Genuine UX (a maintainer landing on a claim URL,
    // reloading once or twice) fits inside 10/min easily.
    @Public()
    @Get('preview')
    @HttpCode(HttpStatus.OK)
    @Throttle({ long: { limit: 10, ttl: 60_000 } })
    @ApiOperation({
        summary: 'Preview a claim invitation without consuming it',
        description:
            'Returns enough metadata for the claim landing page. Throws 400 if the token is expired/already-accepted, 403 if revoked, 404 if unknown.',
    })
    @ApiResponse({ status: 200, type: ClaimPreviewResponseDto })
    async preview(@Query('token') token: string): Promise<ClaimPreviewResponseDto> {
        const invitation = await this.invitations.findConsumable(token ?? '');
        const work = await this.workRepository.findById(invitation.workId);
        if (!work) {
            throw new BadRequestException('work_no_longer_exists');
        }

        return {
            workName: work.name,
            role: invitation.role,
            expiresAt: invitation.tokenExpiresAt.toISOString(),
            expectedProviderUsername:
                (invitation.metadata?.expectedProviderUsername as string | undefined) ?? null,
            sourceUrl: (work as { sourceUrl?: string }).sourceUrl ?? null,
        };
    }

    @Post('accept')
    @HttpCode(HttpStatus.OK)
    @UseGuards(AuthSessionGuard)
    @Throttle({ long: { limit: 10, ttl: 60_000 } })
    @ApiOperation({
        summary: 'Accept a claim invitation',
        description:
            'Member-role acceptance creates a WorkMember row immediately. owner-claim acceptance makes the claimant the owner of the Work (the previous owner stays as a manager), then asks the git provider to transfer the repositories the Work provably made; a transfer the recipient must confirm stays pending until they do.',
    })
    @ApiResponse({ status: 200, type: ClaimAcceptResponseDto })
    async accept(
        @CurrentUser() auth: AuthenticatedUser,
        @Body() dto: ClaimAcceptDto,
    ): Promise<ClaimAcceptResponseDto> {
        const invitation = await this.invitations.findConsumable(dto.token);
        const claimant = await this.authService.getUser(auth.userId);

        if (invitation.role === INVITATION_ROLE_OWNER_CLAIM) {
            return this.acceptOwnerClaim(invitation, claimant);
        }
        return this.acceptMember(invitation, claimant.id);
    }

    private async acceptMember(
        invitation: WorkInvitation,
        claimantUserId: string,
    ): Promise<ClaimAcceptResponseDto> {
        if (
            invitation.role !== WorkMemberRole.MANAGER &&
            invitation.role !== WorkMemberRole.EDITOR &&
            invitation.role !== WorkMemberRole.VIEWER
        ) {
            throw new BadRequestException('invalid_role');
        }
        const work = await this.workRepository.findById(invitation.workId);
        if (!work) {
            throw new BadRequestException('work_no_longer_exists');
        }
        if (work.userId === claimantUserId) {
            throw new BadRequestException('claimant_is_already_owner');
        }

        const existing = await this.memberRepository.findMember(invitation.workId, claimantUserId);
        if (existing) {
            throw new BadRequestException('already_a_member');
        }

        const consumed = await this.invitations.tryAccept(invitation.id, claimantUserId);
        if (!consumed) {
            throw new BadRequestException('invitation_state_changed');
        }

        await this.memberRepository.addMember(
            invitation.workId,
            claimantUserId,
            invitation.role as WorkMemberRole,
            invitation.invitedById,
        );

        return {
            invitationId: invitation.id,
            workId: invitation.workId,
            role: invitation.role,
            transferStatus: 'not_required',
        };
    }

    private async acceptOwnerClaim(
        invitation: WorkInvitation,
        claimant: User,
    ): Promise<ClaimAcceptResponseDto> {
        const claimantUserId = claimant.id;
        const expectedUsername = invitation.metadata?.expectedProviderUsername as
            string | undefined;
        if (!expectedUsername) {
            throw new BadRequestException('owner_claim_missing_provider_username');
        }

        const work = await this.workRepository.findById(invitation.workId);
        if (!work) {
            throw new BadRequestException('work_no_longer_exists');
        }

        const matches = await this.userMatchesProviderLogin(
            claimantUserId,
            work.gitProvider ?? null,
            expectedUsername,
        );
        if (!matches) {
            throw new ForbiddenException('claimant_provider_identity_mismatch');
        }

        // Consumes the invitation and hands the Work over in one transaction. `work` stays as
        // read: the transfers below act with the previous owner's credential, the account that
        // issued the claim.
        const handOver = await this.invitations.acceptOwnerClaim({
            invitation,
            work,
            claimant: { id: claimantUserId, tenantId: claimant.tenantId ?? null },
        });
        if (handOver.ownerChanged) {
            this.logOwnershipClaimed(invitation, claimantUserId, handOver.previousOwnerId);
        }

        const transferState = await this.attemptRepoTransfers(work, expectedUsername);
        await this.invitations.setTransferState(invitation.id, transferState);

        const acceptanceUrl = transferState.repoTransfers?.find(
            (r) => r.providerAcceptanceUrl,
        )?.providerAcceptanceUrl;

        const response: ClaimAcceptResponseDto = {
            invitationId: invitation.id,
            workId: invitation.workId,
            role: invitation.role,
            transferStatus: transferState.status,
        };
        if (acceptanceUrl) {
            response.providerAcceptanceUrl = acceptanceUrl;
        }
        if (transferState.repoTransfers?.length) {
            // The provider's error text of a failed transfer stays in the stored state (for
            // the inviter); the claimant gets each repository and its status.
            response.repoTransfers = transferState.repoTransfers.map(
                ({ error: _error, ...record }) => record,
            );
        }
        return response;
    }

    /** The Work's activity feed records the hand-over, as it records every other role change. */
    private logOwnershipClaimed(
        invitation: WorkInvitation,
        claimantUserId: string,
        previousOwnerId: string,
    ): void {
        this.activityLogService
            .log({
                userId: claimantUserId,
                workId: invitation.workId,
                actionType: ActivityActionType.MEMBER_ROLE_CHANGED,
                action: 'member.ownership_claimed',
                status: ActivityStatus.COMPLETED,
                summary: 'Took over ownership of the work; the previous owner is now a manager',
                details: { invitationId: invitation.id, previousOwnerId, role: 'owner' },
            })
            .catch(() => {});
    }

    /**
     * Hand the claimant only the repositories this Work provably made, by the names it
     * recorded (`planClaimRepositoryTransfers`): a derived `<slug>-data` / `<slug>-website`
     * can be another Work's repository, and a transfer is for good. Every other repository
     * is kept where it is: one log line with the detailed reason, and a `kept` record with a
     * coarse one (the response goes to the claimant, and the detail can name another
     * account's repository). The claim itself is already accepted and stays so.
     *
     * Both the reads and the transfers use the Work owner's own credential (no `workId`, so
     * never the platform token): the same account that issued the claim.
     */
    private async attemptRepoTransfers(
        work: Work,
        newOwner: string,
    ): Promise<WorkInvitationTransferState> {
        if (!work.owner) {
            return { status: 'pending_recipient_acceptance' };
        }

        const providerId = work.gitProvider ?? 'github';
        const credential = { providerId, userId: work.userId };
        const plans = await planClaimRepositoryTransfers(work, {
            otherWorksNaming: (owner, repo) =>
                this.workRepository.findOtherWorksResolvingToRepository(owner, repo, work.id),
            identity: (owner, repo) =>
                this.gitFacade.getRepositoryIdentity(owner, repo, credential),
        });

        const repoTransfers: RepoTransferRecord[] = [];
        for (const plan of plans) {
            const { owner, repo } = plan;
            if (!plan.transfer) {
                this.logger.warn(
                    `Owner-claim of Work ${work.id}: kept ${plan.fullName} (${plan.role} repository), not transferred: ${plan.reason}`,
                );
                repoTransfers.push({
                    owner,
                    repo,
                    status: 'kept',
                    reason: CLAIM_KEPT_REPOSITORY_REASONS[plan.code],
                });
                continue;
            }
            try {
                const result = await this.gitFacade.transferRepository(
                    owner,
                    repo,
                    { newOwner },
                    credential,
                );
                repoTransfers.push({
                    owner,
                    repo,
                    status: result.status,
                    providerAcceptanceUrl: result.providerAcceptanceUrl,
                });
            } catch (err) {
                repoTransfers.push({
                    owner,
                    repo,
                    status: 'failed',
                    error:
                        err instanceof Error
                            ? err.message
                            : 'unknown_error_transferring_repository',
                });
            }
        }

        return { status: transferStatusOf(repoTransfers), repoTransfers };
    }

    private async userMatchesProviderLogin(
        userId: string,
        providerId: string | null,
        expectedLogin: string,
    ): Promise<boolean> {
        const accounts = await this.authAccountRepository.findProviderAccountsByUserId(userId);
        const expected = expectedLogin.trim().toLowerCase();
        for (const acc of accounts) {
            const accLogin = (acc.username ?? '').trim().toLowerCase();
            if (!accLogin) continue;
            if (providerId && acc.providerId !== providerId) continue;
            if (accLogin === expected) return true;
        }
        return false;
    }
}

/**
 * The claim's overall transfer status, from the transfers it asked for. A `kept` repository
 * was never asked for, so it does not count — except that a claim which asked for none at all
 * (every repository kept) reports `failed`: nothing was handed over. A Work whose kind has no
 * repository at all has nothing to hand over: `not_required`.
 */
function transferStatusOf(records: RepoTransferRecord[]): WorkInvitationTransferState['status'] {
    if (records.length === 0) {
        return 'not_required';
    }
    const requested = records.filter((record) => record.status !== 'kept');
    if (requested.length === 0 || requested.every((record) => record.status === 'failed')) {
        return 'failed';
    }
    if (requested.every((record) => record.status === 'completed')) {
        return 'completed';
    }
    return 'pending_recipient_acceptance';
}
