import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { Work } from '../../entities/work.entity';
import {
    CLAIM_TRANSFER_CHECK_INTERVAL_MS,
    WorkClaimTransferFollowService,
    planClaimTransferFollow,
    type ClaimTransferFollowPatch,
    type ConfirmedRepositoryMove,
} from '../work-claim-transfer-follow.service';

const ORG = 'ever-works-cloud';
const CLAIMANT = 'alice';

/**
 * A managed (Ever Works Git) Directory Work as `managedRepositoryFields` records it: the org as
 * its owner, its one repository under the `work` and `data` roles, and the website repository it
 * made under the slug-derived name.
 */
function managedWork(over: Partial<Work> = {}): Work {
    return Object.assign(new Work(), {
        id: 'w-1',
        kind: 'directory',
        slug: 'awesome-go',
        owner: ORG,
        storageProvider: 'ever-works-git',
        gitProvider: 'github',
        user: { username: 'previous-owner' },
        sourceRepository: {
            url: `https://github.com/${ORG}/alice-awesome-go`,
            owner: ORG,
            repo: 'alice-awesome-go',
            type: 'data_repo',
            importedAt: new Date('2026-01-01T00:00:00Z'),
            repositoryId: '111111',
            relatedRepositories: {
                work: { owner: ORG, repo: 'alice-awesome-go' },
                data: { owner: ORG, repo: 'alice-awesome-go' },
            },
        },
        websiteRepositoryFullName: `${ORG}/awesome-go-website`,
        websiteRepositoryId: '222222',
        ...over,
    });
}

/** A Directory Work on its owner's own GitHub: no linked-repository record at all. */
function ownGithubWork(): Work {
    return Object.assign(new Work(), {
        id: 'w-2',
        kind: 'directory',
        slug: 'awesome-go',
        owner: 'bob',
        storageProvider: 'user-github',
        gitProvider: 'github',
        user: { username: 'bob' },
        sourceRepository: null,
        websiteRepositoryFullName: 'bob/awesome-go-website',
        websiteRepositoryId: '333333',
    });
}

function moved(from: string, to: string): ConfirmedRepositoryMove {
    const [fromOwner, fromRepo] = from.split('/');
    const [toOwner, toRepo] = to.split('/');
    return { from: { owner: fromOwner, repo: fromRepo }, to: { owner: toOwner, repo: toRepo } };
}

function resolvedAfter(work: Work, patch: ClaimTransferFollowPatch | null): Work {
    return Object.assign(work, patch);
}

describe('planClaimTransferFollow', () => {
    it('points every role of a managed Work at the claimant once both repositories moved', () => {
        const work = managedWork();
        const patch = planClaimTransferFollow(work, [
            moved(`${ORG}/alice-awesome-go`, `${CLAIMANT}/alice-awesome-go`),
            moved(`${ORG}/awesome-go-website`, `${CLAIMANT}/awesome-go-website`),
        ]);

        expect(patch).toEqual({
            owner: CLAIMANT,
            sourceRepository: expect.objectContaining({
                url: `https://github.com/${CLAIMANT}/alice-awesome-go`,
                owner: CLAIMANT,
                repo: 'alice-awesome-go',
                repositoryId: '111111',
                relatedRepositories: {
                    work: { owner: CLAIMANT, repo: 'alice-awesome-go' },
                    data: { owner: CLAIMANT, repo: 'alice-awesome-go' },
                },
            }),
            websiteRepositoryFullName: `${CLAIMANT}/awesome-go-website`,
        });
        const followed = resolvedAfter(work, patch);
        expect(followed.getRepoOwner('data')).toBe(CLAIMANT);
        expect(followed.getRepoOwner('website')).toBe(CLAIMANT);
        expect(followed.getWebsiteRepo()).toBe('awesome-go-website');
    });

    it('keeps a repository that did not move where it lives when the Work owner follows', () => {
        const work = managedWork();
        const patch = planClaimTransferFollow(work, [
            moved(`${ORG}/alice-awesome-go`, `${CLAIMANT}/alice-awesome-go`),
        ]);

        expect(patch?.owner).toBe(CLAIMANT);
        expect(patch?.sourceRepository?.relatedRepositories?.website).toEqual({
            owner: ORG,
            repo: 'awesome-go-website',
        });
        expect(patch).not.toHaveProperty('websiteRepositoryFullName');
        const followed = resolvedAfter(work, patch);
        expect(followed.getRepoOwner('data')).toBe(CLAIMANT);
        expect(followed.getRepoOwner('website')).toBe(ORG);
    });

    it('changes nothing on a Work with no record to keep the repositories that stayed', () => {
        const patch = planClaimTransferFollow(ownGithubWork(), [
            moved('bob/awesome-go-website', `${CLAIMANT}/awesome-go-website`),
        ]);

        expect(patch).toBeNull();
    });

    it('follows a Work with no record when every role it resolves moved', () => {
        const patch = planClaimTransferFollow(ownGithubWork(), [
            moved('bob/awesome-go-data', `${CLAIMANT}/awesome-go-data`),
            moved('bob/awesome-go', `${CLAIMANT}/awesome-go`),
            moved('bob/awesome-go-website', `${CLAIMANT}/awesome-go-website`),
        ]);

        expect(patch).toEqual({
            owner: CLAIMANT,
            websiteRepositoryFullName: `${CLAIMANT}/awesome-go-website`,
        });
    });

    it('changes nothing when no repository of the Work moved', () => {
        const patch = planClaimTransferFollow(managedWork(), [
            moved(`${ORG}/another-work-data`, `${CLAIMANT}/another-work-data`),
        ]);

        expect(patch).toEqual({});
    });
});

const CLAIMANT_USER = 'claimant-user';

type TransferRecord = { owner: string; repo: string; status: string; reason?: string };

function waiting(owner: string, repo: string): TransferRecord {
    return { owner, repo, status: 'pending_recipient_acceptance' };
}

/** An owner-claim accepted by `CLAIMANT`, who owns the Work since, with both transfers waiting. */
function acceptedClaim(over: { [key: string]: unknown } = {}) {
    return {
        id: 'inv-1',
        workId: 'w-1',
        role: 'owner-claim',
        status: 'accepted',
        acceptedByUserId: CLAIMANT_USER,
        metadata: { expectedProviderUsername: CLAIMANT },
        transferState: {
            status: 'pending_recipient_acceptance',
            repoTransfers: [waiting(ORG, 'alice-awesome-go'), waiting(ORG, 'awesome-go-website')],
        },
        ...over,
    };
}

describe('WorkClaimTransferFollowService.followCompletedTransfers', () => {
    const NOW = Date.parse('2026-12-21T12:00:00Z');
    let invitations: { listForWork: jest.Mock; updateTransferState: jest.Mock };
    let works: { update: jest.Mock };
    let git: { getRepositoryIdentity: jest.Mock };
    let publisher: { transaction: jest.Mock; changed: jest.Mock };
    let answers: { [fullName: string]: { id: string; fullName: string } };
    let service: WorkClaimTransferFollowService;

    beforeEach(() => {
        invitations = {
            listForWork: jest.fn().mockResolvedValue([acceptedClaim()]),
            updateTransferState: jest.fn().mockResolvedValue(undefined),
        };
        works = { update: jest.fn().mockResolvedValue(null) };
        answers = {};
        git = {
            getRepositoryIdentity: jest.fn(
                async (owner: string, repo: string) => answers[`${owner}/${repo}`] ?? null,
            ),
        };
        publisher = {
            transaction: jest.fn(async (fn: (manager: unknown) => Promise<unknown>) => fn({})),
            changed: jest.fn().mockResolvedValue(1),
        };
        service = new WorkClaimTransferFollowService(
            invitations as never,
            works as never,
            git as never,
            publisher as never,
        );
    });

    const claimedWork = () => managedWork({ userId: CLAIMANT_USER });

    function answerBoth(): void {
        answers[`${CLAIMANT}/alice-awesome-go`] = {
            id: '111111',
            fullName: `${CLAIMANT}/alice-awesome-go`,
        };
        answers[`${CLAIMANT}/awesome-go-website`] = {
            id: '222222',
            fullName: `${CLAIMANT}/awesome-go-website`,
        };
    }

    it('points the Work at the claimant once GitHub answers both repositories there', async () => {
        answerBoth();
        const work = claimedWork();

        await expect(service.followCompletedTransfers(work, NOW)).resolves.toBe(true);

        expect(git.getRepositoryIdentity).toHaveBeenCalledWith(CLAIMANT, 'alice-awesome-go', {
            providerId: 'github',
            userId: CLAIMANT_USER,
        });
        expect(works.update).toHaveBeenCalledWith(
            'w-1',
            expect.objectContaining({
                owner: CLAIMANT,
                websiteRepositoryFullName: `${CLAIMANT}/awesome-go-website`,
            }),
        );
        expect(work.getRepoOwner('data')).toBe(CLAIMANT);
        expect(work.getRepoOwner('website')).toBe(CLAIMANT);
        expect(invitations.updateTransferState).toHaveBeenCalledWith('inv-1', {
            status: 'completed',
            repoTransfers: [
                { owner: ORG, repo: 'alice-awesome-go', status: 'completed' },
                { owner: ORG, repo: 'awesome-go-website', status: 'completed' },
            ],
        });
        expect(publisher.changed).toHaveBeenCalledWith({}, 'work', 'w-1', 'work.updated', {
            changedFields: ['repoUrls'],
        });
    });

    it('changes nothing while the claimant has not accepted the transfers', async () => {
        const work = claimedWork();

        await expect(service.followCompletedTransfers(work, NOW)).resolves.toBe(false);

        expect(git.getRepositoryIdentity).toHaveBeenCalledTimes(2);
        expect(works.update).not.toHaveBeenCalled();
        expect(invitations.updateTransferState).not.toHaveBeenCalled();
        expect(work.getRepoOwner('data')).toBe(ORG);
    });

    it('never follows a repository GitHub answers with another id', async () => {
        answers[`${CLAIMANT}/alice-awesome-go`] = {
            id: '999999',
            fullName: `${CLAIMANT}/alice-awesome-go`,
        };

        await expect(service.followCompletedTransfers(claimedWork(), NOW)).resolves.toBe(false);

        expect(works.update).not.toHaveBeenCalled();
        expect(invitations.updateTransferState).not.toHaveBeenCalled();
    });

    it('follows the repository already moved and keeps waiting for the other', async () => {
        answers[`${CLAIMANT}/alice-awesome-go`] = {
            id: '111111',
            fullName: `${CLAIMANT}/alice-awesome-go`,
        };
        const work = claimedWork();

        await expect(service.followCompletedTransfers(work, NOW)).resolves.toBe(true);

        expect(work.getRepoOwner('data')).toBe(CLAIMANT);
        expect(work.getRepoOwner('website')).toBe(ORG);
        expect(invitations.updateTransferState).toHaveBeenCalledWith('inv-1', {
            status: 'pending_recipient_acceptance',
            repoTransfers: [
                { owner: ORG, repo: 'alice-awesome-go', status: 'completed' },
                waiting(ORG, 'awesome-go-website'),
            ],
        });
    });

    it('never asks about a transfer that failed or was kept', async () => {
        invitations.listForWork.mockResolvedValue([
            acceptedClaim({
                transferState: {
                    status: 'failed',
                    repoTransfers: [
                        { owner: ORG, repo: 'alice-awesome-go', status: 'failed' },
                        { owner: ORG, repo: 'awesome-go-website', status: 'kept', reason: 'x' },
                    ],
                },
            }),
        ]);

        await expect(service.followCompletedTransfers(claimedWork(), NOW)).resolves.toBe(false);

        expect(git.getRepositoryIdentity).not.toHaveBeenCalled();
        expect(works.update).not.toHaveBeenCalled();
    });

    it('leaves the Work alone while its owner is not the claimant', async () => {
        answerBoth();

        await expect(
            service.followCompletedTransfers(managedWork({ userId: 'previous-owner-user' }), NOW),
        ).resolves.toBe(false);

        expect(git.getRepositoryIdentity).not.toHaveBeenCalled();
        expect(works.update).not.toHaveBeenCalled();
    });

    it('asks again after the interval when GitHub could not be read', async () => {
        git.getRepositoryIdentity.mockRejectedValue(new Error('socket hang up'));
        const work = claimedWork();

        await expect(service.followCompletedTransfers(work, NOW)).resolves.toBe(false);
        await expect(service.followCompletedTransfers(work, NOW + 1_000)).resolves.toBe(false);
        expect(git.getRepositoryIdentity).toHaveBeenCalledTimes(2);
        expect(works.update).not.toHaveBeenCalled();

        git.getRepositoryIdentity.mockImplementation(
            async (owner: string, repo: string) => answers[`${owner}/${repo}`] ?? null,
        );
        answerBoth();
        const later = NOW + CLAIM_TRANSFER_CHECK_INTERVAL_MS + 1;
        await expect(service.followCompletedTransfers(work, later)).resolves.toBe(true);
        expect(work.getRepoOwner('data')).toBe(CLAIMANT);
    });

    it('never fails the caller when the invitations cannot be read, and logs why', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        invitations.listForWork.mockRejectedValue(new Error('connection terminated'));

        try {
            await expect(service.followCompletedTransfers(claimedWork(), NOW)).resolves.toBe(false);
            expect(works.update).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection terminated'));
        } finally {
            warn.mockRestore();
        }
    });

    it('keeps a Work with no record for the repositories that stayed as it is', async () => {
        const work = Object.assign(ownGithubWork(), { userId: CLAIMANT_USER });
        invitations.listForWork.mockResolvedValue([
            acceptedClaim({
                transferState: {
                    status: 'pending_recipient_acceptance',
                    repoTransfers: [waiting('bob', 'awesome-go-website')],
                },
            }),
        ]);
        answers[`${CLAIMANT}/awesome-go-website`] = {
            id: '333333',
            fullName: `${CLAIMANT}/awesome-go-website`,
        };

        await expect(service.followCompletedTransfers(work, NOW)).resolves.toBe(false);

        expect(works.update).not.toHaveBeenCalled();
        expect(work.getRepoOwner('website')).toBe('bob');
        expect(invitations.updateTransferState).toHaveBeenCalledWith('inv-1', {
            status: 'completed',
            repoTransfers: [{ owner: 'bob', repo: 'awesome-go-website', status: 'completed' }],
        });
    });
});
