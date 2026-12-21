import type { GitRepositoryIdentity } from '@ever-works/plugin';
import type { RepoTransferRecord, WorkInvitationTransferState } from '../entities/types';
import { isAppWorkKind } from '@ever-works/contracts';
import { hasRepositoryRole, isRepositoryWork, type WorkKindSubject } from './repository-work-guard';
import {
    GITHUB_REPOSITORY_ID,
    failureCode,
    recordedWebsiteRepositoryId,
    websiteRepositoryTarget,
    type WebsiteRepositoryOwner,
    type WebsiteRepositoryOwnershipReads,
} from './website-repository-ownership';

/**
 * Owner-claim repository transfer — which repositories may an accepted owner-claim hand to the
 * claimant?
 *
 * A transfer is for good: the repository leaves the account it lives under, with the Work
 * owner's own credential (`ClaimController` passes no `workId`, so `GitFacadeService` never
 * answers the platform token). It used to transfer `<slug>-data` and `<slug>-website` under
 * `works.owner`, names derived from the slug, which is unique per account only. On managed
 * storage every account's repositories live in ONE GitHub org, so for an owner whose token
 * can administer that org a derived name can be ANOTHER account's Work's repository — and a
 * Work whose repository was recorded under another name never had it transferred at all.
 *
 * The rule here: a repository is transferred only when this Work provably MADE it, by the name
 * it recorded; anything else is kept where it is and the claim says so (the claim itself is
 * still accepted):
 *
 *   - **data**: never a Repository Work's (it wraps an existing repository); on Ever Works Git
 *     storage only (the platform's provider never adopts an
 *     existing repository there, so a recorded id is a creation record; anywhere else the
 *     repository may be the owner's own, linked or imported and its id only refreshed), the
 *     recorded `sourceRepository.relatedRepositories.data`, which must be the repository the
 *     Work was created with and carry the GitHub id recorded then — the rule the anonymous-Work
 *     cleanup deletes by (see #3570).
 *   - **website**: the record the Work delete removes by (see #3572): the GitHub id recorded
 *     for the name the Work resolves to now (`recordedWebsiteRepositoryId`). An App Work's Work
 *     Repository instead needs `createdByThisWork` (a fork or private copy this Work made,
 *     never a link or an adopted fork), not to be the upstream, and the id recorded at
 *     creation.
 *   - both: no other Work of this database names it, and GitHub answers that id under that
 *     name (not renamed, transferred or replaced since).
 *
 * Pure decisions over two reads, so the rule is tested without a database or GitHub. Never
 * throws: a read that fails keeps that repository.
 */

/** A repository role an owner-claim considers (the `work` repository was never transferred). */
export type ClaimRepositoryRole = 'data' | 'website';

/** Why a repository was kept: {@link CLAIM_KEPT_REPOSITORY_REASONS} words each for the claimant. */
export type ClaimRepositoryKeepCode =
    | 'not_created_by_this_work'
    | 'named_by_another_work'
    | 'not_answered'
    | 'changed'
    | 'check_failed';

/**
 * The reason a claim response (read by the CLAIMANT, not the Work owner) carries for a kept
 * repository. Deliberately coarse: the detailed {@link ClaimRepositoryTransferPlan.reason}
 * can name the repository GitHub answers instead — another account's — so it goes to the
 * server log only.
 */
export const CLAIM_KEPT_REPOSITORY_REASONS: Readonly<Record<ClaimRepositoryKeepCode, string>> = {
    not_created_by_this_work:
        'nothing records this Work creating it, so it may not be this Work’s repository',
    named_by_another_work: 'another Work uses it',
    not_answered: 'the git provider does not answer it with the inviter’s access',
    changed: 'it is no longer the repository this Work created (renamed, transferred or replaced)',
    check_failed: 'it could not be checked right now',
};

/** The Work fields the plan reads; the `Work` entity satisfies it. */
export interface ClaimTransferWork extends WebsiteRepositoryOwner, WorkKindSubject {
    readonly storageProvider?: string | null;
    readonly sourceRepository?: ClaimTransferSource | null;
    getRepoOwner(role: ClaimRepositoryRole): string;
    getDataRepo(): string;
}

/** The parts of `works.sourceRepository` the plan reads. */
export interface ClaimTransferSource {
    readonly owner?: string;
    readonly repo?: string;
    readonly type?: string;
    readonly repositoryId?: string;
    readonly createdByThisWork?: boolean;
    readonly upstream?: { readonly owner?: string; readonly repo?: string } | null;
    readonly relatedRepositories?: {
        readonly data?: { readonly owner?: string; readonly repo?: string } | null;
    } | null;
}

/** Same two reads as the website delete: other Works naming a repository, GitHub's identity. */
export type ClaimRepositoryTransferReads = WebsiteRepositoryOwnershipReads;

/**
 * One repository the claim considered. `transfer: true` only when every check held; otherwise
 * `code` says why it stays and `reason` says it in detail, for the server log. (One shape
 * rather than a union on `transfer`: the agent package compiles without `strictNullChecks`,
 * where a boolean discriminant does not narrow.)
 */
export interface ClaimRepositoryTransferPlan {
    readonly role: ClaimRepositoryRole;
    readonly owner: string;
    readonly repo: string;
    readonly fullName: string;
    readonly transfer: boolean;
    readonly code?: ClaimRepositoryKeepCode;
    readonly reason?: string;
}

type Target = Pick<ClaimRepositoryTransferPlan, 'role' | 'owner' | 'repo' | 'fullName'>;

/** The storage whose provider only ever creates repositories (`EverWorksGitProvider`). */
const EVER_WORKS_GIT_STORAGE = 'ever-works-git';

/**
 * Every repository role this Work's kind provisions, in transfer order (data, then website),
 * each with the decision. A repository two roles resolve to is listed once.
 */
export async function planClaimRepositoryTransfers(
    work: ClaimTransferWork,
    reads: ClaimRepositoryTransferReads,
): Promise<ClaimRepositoryTransferPlan[]> {
    const plans: ClaimRepositoryTransferPlan[] = [];
    if (hasRepositoryRole(work, 'data')) {
        plans.push(await planDataRepository(work, reads));
    }
    if (hasRepositoryRole(work, 'website')) {
        const website = isAppWorkKind(work.kind)
            ? await planAppWorkRepository(work, reads)
            : await planWebsiteRepository(work, reads);
        const fullName = website.fullName.toLowerCase();
        if (!plans.some((plan) => plan.fullName.toLowerCase() === fullName)) {
            plans.push(website);
        }
    }
    return plans;
}

/**
 * The claim's overall transfer status, from the transfers it asked for. A `kept` repository
 * was never asked for, so it does not count — except that a claim which asked for none at all
 * (every repository kept) reports `failed`: nothing was handed over. A Work whose kind has no
 * repository at all has nothing to hand over: `not_required`.
 */
export function transferStatusOf(
    records: RepoTransferRecord[],
): WorkInvitationTransferState['status'] {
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

async function planDataRepository(
    work: ClaimTransferWork,
    reads: ClaimRepositoryTransferReads,
): Promise<ClaimRepositoryTransferPlan> {
    const source = work.sourceRepository ?? null;
    const recorded = source?.relatedRepositories?.data;
    const target =
        recorded?.owner && recorded.repo
            ? at('data', recorded.owner, recorded.repo)
            : at('data', work.getRepoOwner('data'), work.getDataRepo());
    const notCreated = (reason: string) => keep(target, 'not_created_by_this_work', reason);

    if (isRepositoryWork(work)) {
        return notCreated('it is the existing repository a Repository Work wraps');
    }
    if (work.storageProvider !== EVER_WORKS_GIT_STORAGE) {
        return notCreated(
            'its storage is not Ever Works Git, so nothing records the platform creating it (it may be the owner’s own, linked or imported)',
        );
    }
    if (!recorded?.owner || !recorded.repo) {
        return notCreated('no data repository is recorded for this Work');
    }
    if (!source.owner || !source.repo || !sameName(source.owner, source.repo, target)) {
        return notCreated('it is not the repository this Work was created with');
    }
    return confirmRecordedRepository(
        target,
        source.repositoryId,
        'no GitHub id was recorded for it when this Work created it',
        reads,
    );
}

async function planWebsiteRepository(
    work: ClaimTransferWork,
    reads: ClaimRepositoryTransferReads,
): Promise<ClaimRepositoryTransferPlan> {
    const resolved = websiteRepositoryTarget(work);
    return confirmRecordedRepository(
        at('website', resolved.owner, resolved.repo),
        recordedWebsiteRepositoryId(work),
        'this Work has no record of creating it (no GitHub id was recorded for that name), so it may be another Work’s',
        reads,
    );
}

/**
 * An App Work's `website` role is its Work Repository, recorded at creation as the top-level
 * `sourceRepository` owner/repo — the same facts the Work delete reads
 * (`WorkLifecycleService.websiteRoleRemoval`).
 */
async function planAppWorkRepository(
    work: ClaimTransferWork,
    reads: ClaimRepositoryTransferReads,
): Promise<ClaimRepositoryTransferPlan> {
    const resolved = websiteRepositoryTarget(work);
    const target = at('website', resolved.owner, resolved.repo);
    const notCreated = (reason: string) => keep(target, 'not_created_by_this_work', reason);
    const source = work.sourceRepository ?? null;

    if (source?.createdByThisWork !== true) {
        return notCreated(
            source?.type === 'app_fork'
                ? 'this Work did not create that fork (it adopted an existing one)'
                : 'the platform never created it (a linked repository)',
        );
    }
    const upstream = source.upstream;
    if (upstream?.owner && upstream.repo && sameName(upstream.owner, upstream.repo, target)) {
        return notCreated('it is the upstream repository');
    }
    if (!source.owner || !source.repo || !sameName(source.owner, source.repo, target)) {
        return notCreated('it is not the repository this Work was created with');
    }
    return confirmRecordedRepository(
        target,
        source.repositoryId,
        'no GitHub id was recorded for it when this Work created it (a fork records none)',
        reads,
    );
}

/** The id recorded at creation, no other Work naming it, and GitHub answering that id there. */
async function confirmRecordedRepository(
    target: Target,
    repositoryId: string | null | undefined,
    noRecordedId: string,
    reads: ClaimRepositoryTransferReads,
): Promise<ClaimRepositoryTransferPlan> {
    const recordedId = typeof repositoryId === 'string' ? repositoryId.trim() : '';
    if (!GITHUB_REPOSITORY_ID.test(recordedId)) {
        return keep(target, 'not_created_by_this_work', noRecordedId);
    }

    let others: readonly string[];
    try {
        others = await reads.otherWorksNaming(target.owner, target.repo);
    } catch (error) {
        return keep(
            target,
            'check_failed',
            `the other Works naming it could not be listed (${failureCode(error)})`,
        );
    }
    if (others.length > 0) {
        return keep(target, 'named_by_another_work', `${others.length} other Work(s) name it`);
    }

    let identity: GitRepositoryIdentity | null;
    try {
        identity = await reads.identity(target.owner, target.repo);
    } catch (error) {
        return keep(
            target,
            'check_failed',
            `GitHub could not be asked about it (${failureCode(error)})`,
        );
    }
    if (!identity) {
        return keep(
            target,
            'not_answered',
            'GitHub does not answer it (already gone, or not readable)',
        );
    }
    if (
        identity.id !== recordedId ||
        identity.fullName.toLowerCase() !== target.fullName.toLowerCase()
    ) {
        return keep(
            target,
            'changed',
            `GitHub answers ${identity.fullName} (id ${identity.id}) for it, not the repository this Work created (id ${recordedId}): renamed, transferred or replaced`,
        );
    }
    return { ...target, transfer: true };
}

function at(role: ClaimRepositoryRole, owner: string, repo: string): Target {
    return { role, owner, repo, fullName: `${owner}/${repo}` };
}

function keep(
    target: Target,
    code: ClaimRepositoryKeepCode,
    reason: string,
): ClaimRepositoryTransferPlan {
    return { ...target, transfer: false, code, reason };
}

function sameName(owner: string, repo: string, target: Target): boolean {
    return (
        owner.toLowerCase() === target.owner.toLowerCase() &&
        repo.toLowerCase() === target.repo.toLowerCase()
    );
}
