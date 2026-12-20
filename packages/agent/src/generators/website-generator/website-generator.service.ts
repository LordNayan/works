import { Injectable, Logger, Optional } from '@nestjs/common';
import type { GitRepository } from '@ever-works/plugin';
import { GitFacadeService } from '../../facades/git.facade';
import { WorkRepository } from '../../database/repositories/work.repository';
import { BranchSyncService } from './branch-sync.service';
import { WebsiteRepositoryCreationMethod } from '../../items-generator/dto/create-items-generator.dto';
import { Work } from '../../entities/work.entity';
import { User } from '../../entities/user.entity';
import { getWorkOwner } from '../../utils/work.utils';
import * as fs from 'node:fs/promises';
import { cloneFreshRepository } from '../../utils/fresh-repository-clone.utils';
import { assertCreatedRepositoryTarget } from '../../utils/git-repository.utils';
import { withOwnCheckouts } from '../../utils/own-checkout.utils';
import { throwIfGenerationCancelled } from '../../utils/generation-cancellation.utils';
import { WebsiteTemplateResolverService } from './website-template-resolver.service';
import { assertNotAppWorkTemplateTarget } from '../../works/repository-work-guard';
import { SiteContentWebsiteRendererService } from '../site-content/site-content-website-renderer.service';
import {
    decideExistingWebsiteRepository,
    GITHUB_REPOSITORY_ID,
    uniqueWebsiteRepositoryName,
    websiteRepositoryNotOwnedError,
    websiteRepositoryTarget,
    type WebsiteRepositoryOwnershipReads,
} from '../../works/website-repository-ownership';

type WebsiteGenerationOptions = {
    signal?: AbortSignal;
};

@Injectable()
export class WebsiteGeneratorService {
    private readonly logger = new Logger(WebsiteGeneratorService.name);

    constructor(
        private readonly gitFacade: GitFacadeService,
        private readonly branchSyncService: BranchSyncService,
        private readonly websiteTemplateResolver: WebsiteTemplateResolverService,
        // Kind-aware generation: renders a content kind's posts and copy into
        // the template after each sync. @Optional() and appended last so
        // existing positional constructions keep working.
        @Optional() private readonly siteContentRenderer?: SiteContentWebsiteRendererService,
        // Website repository ownership: records the website repository a create of this Work
        // MADE, and lists the other Works naming one a create FOUND. @Optional() and appended
        // last for the same positional constructions; unbound, nothing is recorded and no other
        // Work is seen (a found repository is then reused as before).
        @Optional() private readonly workRepository?: WorkRepository,
    ) {}

    private async waitForTargetRepository(
        work: Work,
        user: User,
        owner: string,
        repo: string,
        options: WebsiteGenerationOptions = {},
    ) {
        throwIfGenerationCancelled(options.signal);

        const workOwner = getWorkOwner(work);
        const committer = work.resolveCommitter(user);

        const repoDir = await cloneFreshRepository(
            this.gitFacade,
            {
                owner,
                repo,
                committer,
                userId: workOwner.id,
                providerId: work.gitProvider,
                workId: work.id,
            },
            this.logger,
        );
        throwIfGenerationCancelled(options.signal);

        await fs.rm(repoDir, { recursive: true, force: true }).catch(() => {});
    }

    private async ensureTemplateDefaultBranch(work: Work, userId: string): Promise<void> {
        const template = await this.websiteTemplateResolver.resolveForWork(work);
        const targetBranch = template.branch;
        const websiteOwner = work.getRepoOwner('website');
        const websiteRepo = work.getWebsiteRepo();

        try {
            const branches = await this.gitFacade.listBranches(websiteOwner, websiteRepo, {
                userId,
                providerId: work.gitProvider,
                workId: work.id,
            });

            if (!branches.some((branch) => branch.name === targetBranch)) {
                this.logger.warn(
                    `Cannot set default branch to '${targetBranch}' for ${websiteOwner}/${websiteRepo} because the branch does not exist yet`,
                );
                return;
            }

            await this.gitFacade.updateRepository(
                websiteOwner,
                websiteRepo,
                { defaultBranch: targetBranch },
                { userId, providerId: work.gitProvider, workId: work.id },
            );
        } catch (error) {
            this.logger.warn(
                `Failed to set default branch for ${websiteOwner}/${websiteRepo}: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }

    private async duplicate(work: Work, user: User, options: WebsiteGenerationOptions = {}) {
        throwIfGenerationCancelled(options.signal);

        const workOwner = getWorkOwner(work);
        const committer = work.resolveCommitter(user);
        const template = await this.websiteTemplateResolver.resolveForWork(work);

        await this.cleanup(work);
        throwIfGenerationCancelled(options.signal);

        // Clone the template repo into a working copy of this run's own: its `origin` is pointed at
        // this Work's website repository below, and every Work on the template clones the same one.
        const gitOptions = {
            userId: workOwner.id,
            providerId: work.gitProvider,
            workId: work.id,
        };
        await withOwnCheckouts(
            this.gitFacade,
            `work:${work.id}:website-create`,
            [
                {
                    owner: template.owner,
                    repo: template.repo,
                    branch: template.branch,
                    committer,
                },
            ],
            gitOptions,
            async ([templateDir]) => {
                throwIfGenerationCancelled(options.signal);

                // Create target repo — or reuse it only when it is this Work's (see createOwnWebsiteRepository)
                const websiteOwner = work.getRepoOwner('website');
                const websiteRepository = await this.createOwnWebsiteRepository(
                    work,
                    workOwner.id,
                    (name) =>
                        this.gitFacade.createRepository(
                            {
                                name,
                                description: `Website for ${work.name}`,
                                organization: work.organization ? websiteOwner : undefined,
                                isPrivate: true,
                            },
                            gitOptions,
                        ),
                );
                if (!websiteRepository) {
                    throw new Error(
                        `Website repository ${websiteOwner}/${work.getWebsiteRepo()} was not created`,
                    );
                }

                await this.waitForTargetRepository(
                    work,
                    user,
                    websiteRepository.owner,
                    websiteRepository.name,
                    options,
                );
                throwIfGenerationCancelled(options.signal);

                // Push template to target repo
                const targetCloneUrl = await this.gitFacade.getCloneUrl(
                    work.gitProvider,
                    websiteRepository.owner,
                    websiteRepository.name,
                );
                throwIfGenerationCancelled(options.signal);

                // Remove origin and add new one pointing to target
                await this.gitFacade.replaceRemote(
                    work.gitProvider,
                    templateDir,
                    'origin',
                    targetCloneUrl,
                );

                // Push to target
                await this.gitFacade.push({ dir: templateDir, force: true }, gitOptions);
            },
        );
        throwIfGenerationCancelled(options.signal);

        await this.ensureTemplateDefaultBranch(work, workOwner.id);
    }

    private async createUsingTemplate(
        work: Work,
        user: User,
        options: WebsiteGenerationOptions = {},
    ) {
        throwIfGenerationCancelled(options.signal);

        const workOwner = getWorkOwner(work);
        const websiteOwner = work.getRepoOwner('website');
        const template = await this.websiteTemplateResolver.resolveForWork(work);

        const createdWebsiteRepository = await this.createOwnWebsiteRepository(
            work,
            workOwner.id,
            (name) =>
                this.gitFacade.createRepositoryFromTemplate(
                    template.owner,
                    template.repo,
                    {
                        name,
                        organization: work.organization ? websiteOwner : undefined,
                        isPrivate: true,
                    },
                    {
                        userId: workOwner.id,
                        providerId: work.gitProvider,
                        workId: work.id,
                    },
                ),
        );
        throwIfGenerationCancelled(options.signal);

        if (createdWebsiteRepository) {
            await this.waitForTargetRepository(
                work,
                user,
                createdWebsiteRepository.owner,
                createdWebsiteRepository.name,
                options,
            );
        }
    }

    /**
     * Run a create call for the Work's website repository and answer the repository to push
     * into, or refuse before anything is pushed (`works/website-repository-ownership.ts`).
     *
     * A website repository name is derived from the slug, a slug is unique per account only,
     * and managed storage keeps every account's repositories — of every environment — in one
     * org: the provider's create hands back an existing repository of the same name, and the
     * template is then force-pushed over it. So:
     *
     *   - an answer WITH an id means this call made the repository: it is recorded on the Work
     *     (the only record the Work delete accepts);
     *   - an answer WITHOUT an id means it already existed: reused only when it is provably
     *     this Work's, or — for a Work from before the record — when no other Work names it;
     *   - a reserved name (managed storage) another repository already carries is never reused:
     *     the website takes this Work's `-<shortId>` name instead, once, as a data repository
     *     does on a name collision (`EverWorksGitProvider.createRepository`).
     */
    private async createOwnWebsiteRepository(
        work: Work,
        workOwnerId: string,
        create: (name: string) => Promise<GitRepository | null>,
    ): Promise<GitRepository | null> {
        const target = websiteRepositoryTarget(work);
        const found = await this.createAndCheckTarget(create, target.owner, target.repo);
        if (!found) {
            // No repository answered: nothing will be pushed, the caller handles it as before.
            return null;
        }
        if (found.id) {
            await this.recordWebsiteRepository(work, found, false);
            return found;
        }

        const decision = await decideExistingWebsiteRepository(
            work,
            this.ownershipReads(work, workOwnerId),
        );
        if (decision.action === 'reuse') {
            if (!decision.proven) {
                this.logger.warn(
                    `Work ${work.id}: website repository ${target.fullName}: ${decision.note}`,
                );
            }
            return found;
        }
        if (decision.action === 'refuse') {
            throw websiteRepositoryNotOwnedError(target.fullName, decision.reason);
        }

        // `rename`: the reserved name is taken by a repository this Work did not make.
        const fallback = uniqueWebsiteRepositoryName(target.repo, work.id);
        if (!work.sourceRepository || target.repo.toLowerCase().endsWith(fallback.slice(-8))) {
            throw websiteRepositoryNotOwnedError(
                target.fullName,
                'it already exists and this Work did not create it',
            );
        }
        const made = await this.createAndCheckTarget(create, target.owner, fallback);
        if (!made?.id) {
            throw websiteRepositoryNotOwnedError(
                `${target.owner}/${fallback}`,
                `${target.repo} and ${fallback} both already exist, and this Work created neither`,
            );
        }
        this.logger.warn(
            `Work ${work.id}: website repository ${target.fullName} already exists and is not this Work's; created ${made.fullName} instead`,
        );
        await this.recordWebsiteRepository(work, made, true);
        return made;
    }

    /** One create call, its answer checked against the name asked for (wrong account → throws). */
    private async createAndCheckTarget(
        create: (name: string) => Promise<GitRepository | null>,
        owner: string,
        name: string,
    ): Promise<GitRepository | null> {
        const repository = await create(name);
        return repository
            ? assertCreatedRepositoryTarget(repository, owner, name, 'Website repository')
            : null;
    }

    /**
     * Record the website repository a create of this Work MADE (its full name and GitHub id),
     * in memory too, so the rest of this run and the Work delete resolve the same repository.
     * `moveRole` also points the Work's `website` role at it (the reserved name was taken).
     */
    private async recordWebsiteRepository(
        work: Work,
        repository: GitRepository,
        moveRole: boolean,
    ): Promise<void> {
        const id = (repository.id ?? '').trim();
        if (!GITHUB_REPOSITORY_ID.test(id)) {
            this.logger.warn(
                `Work ${work.id}: website repository ${repository.fullName} was created without a GitHub id; nothing recorded, so the Work delete keeps it`,
            );
            return;
        }
        const patch: Partial<Work> = {
            websiteRepositoryFullName: `${repository.owner}/${repository.name}`,
            websiteRepositoryId: id,
        };
        if (moveRole) {
            // Read again: the run may have changed the source record since `work` was loaded.
            const current = this.workRepository
                ? await this.workRepository.findById(work.id)
                : null;
            const source = current?.sourceRepository ?? work.sourceRepository;
            if (source) {
                patch.sourceRepository = {
                    ...source,
                    relatedRepositories: {
                        ...source.relatedRepositories,
                        website: { owner: repository.owner, repo: repository.name },
                    },
                };
            }
        }
        Object.assign(work, patch);
        if (!this.workRepository) {
            this.logger.warn(
                `Work ${work.id}: website repository ${repository.fullName} not recorded (no Work repository bound)`,
            );
            return;
        }
        await this.workRepository.update(work.id, patch);
    }

    /** The reads the ownership decisions make, with the credential this Work's git calls use. */
    private ownershipReads(work: Work, workOwnerId: string): WebsiteRepositoryOwnershipReads {
        return {
            otherWorksNaming: async (owner, repo) =>
                this.workRepository
                    ? this.workRepository.findOtherWorksResolvingToRepository(owner, repo, work.id)
                    : [],
            identity: (owner, repo) =>
                this.gitFacade.getRepositoryIdentity(owner, repo, {
                    userId: workOwnerId,
                    providerId: work.gitProvider,
                    workId: work.id,
                }),
        };
    }

    async initialize(
        work: Work,
        user: User,
        operation: WebsiteRepositoryCreationMethod = WebsiteRepositoryCreationMethod.DUPLICATE,
        options: WebsiteGenerationOptions = {},
    ) {
        // An App Work's `website` role IS its Work Repository. `createRepository`
        // hands back that EXISTING repository, so every method below would
        // force-push the template over the member's code and the branch sync
        // would delete its other branches. Refused before anything runs.
        assertNotAppWorkTemplateTarget(work, 'website repository setup');

        const workOwner = getWorkOwner(work);

        // A content kind's posts and copy are read and checked BEFORE the
        // website is reset to its template, so content that cannot be rendered
        // fails the run while the website still shows what it showed.
        const siteContent = await this.siteContentRenderer?.prepare(work, user, {
            signal: options.signal,
        });

        throwIfGenerationCancelled(options.signal);

        if (operation === WebsiteRepositoryCreationMethod.DUPLICATE) {
            await this.duplicate(work, user, options);
        } else if (operation === WebsiteRepositoryCreationMethod.CREATE_USING_TEMPLATE) {
            try {
                await this.createUsingTemplate(work, user, options);
            } catch {
                throwIfGenerationCancelled(options.signal);
                await this.duplicate(work, user, options);
            }
        } else {
            await this.duplicate(work, user, options);
        }

        throwIfGenerationCancelled(options.signal);
        await this.syncAllBranchesFromTemplate(work, user, true);
        throwIfGenerationCancelled(options.signal);
        await this.ensureTemplateDefaultBranch(work, workOwner.id);
        // The sync just reset the website to its template: put a content
        // kind's generated content back (nothing to do for a directory).
        if (siteContent && !('skipped' in siteContent)) {
            await this.siteContentRenderer.apply(work, user, siteContent, {
                signal: options.signal,
            });
        }
    }

    /** Sync all branches from template to work's website repo */
    async syncAllBranchesFromTemplate(work: Work, user: User, cleanupExtraBranches = false) {
        return this.branchSyncService.syncFromTemplate(work, user, cleanupExtraBranches);
    }

    /**
     * Delete the repository the Work's `website` role resolves to, UNCONDITIONALLY.
     *
     * Precondition: the caller has proven the repository is this Work's. The name is derived
     * from the slug and, on managed storage, every account's repositories share one org and
     * this call uses the platform token, so the same name can be another Work's. The only
     * caller, `WorkLifecycleService.deleteWork`, runs `websiteRepositoryRemoval` first
     * (`works/website-repository-ownership.ts`: recorded id, no other Work naming it, GitHub
     * answering that id under that name). A new caller must make the same check.
     */
    async removeRepository(work: Work, _user: User): Promise<void> {
        const workOwner = getWorkOwner(work);

        await this.gitFacade.deleteRepository(work.getRepoOwner('website'), work.getWebsiteRepo(), {
            userId: workOwner.id,
            providerId: work.gitProvider,
            workId: work.id,
        });
    }

    public async cleanup(work: Work) {
        const dataDir = await this.gitFacade.getLocalDir(
            work.gitProvider,
            work.getRepoOwner('website'),
            work.getWebsiteRepo(),
        );

        return fs.rm(dataDir, { recursive: true, force: true });
    }
}
