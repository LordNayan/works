import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { FacadeCloneOptions, GitFacadeOptions, GitFacadeService } from '../facades/git.facade';

const logger = new Logger('OwnCheckout');

type CheckoutFacade = Pick<GitFacadeService, 'cloneOrPull' | 'removeLocalDir'>;

/**
 * Clone each repository into a working copy that only this call uses, hand the folders to `use` (in
 * the order of `clones`), and remove them afterwards, also when a clone or `use` fails.
 *
 * Without a checkout key, every caller in the process shares ONE folder per repository, and
 * identical clones that run at the same time share one git operation. That is fine for reading. It
 * is not fine for a caller that commits in the folder, or that points its `origin` at another
 * repository and force-pushes (how a website is made from its template): a second call at the same
 * time deletes the folder under the first one, or changes where the first one's push goes.
 *
 * @param scope - Who the copies are for, as in `work:<workId>:<role>`; a random part is added.
 */
export async function withOwnCheckouts<T>(
    gitFacade: CheckoutFacade,
    scope: string,
    clones: readonly Omit<FacadeCloneOptions, 'checkoutKey'>[],
    options: GitFacadeOptions,
    use: (dirs: string[]) => Promise<T>,
): Promise<T> {
    // One key per clone: a key names the folder by itself, whatever the repository.
    const checkouts = clones.map((clone) => ({
        ...clone,
        checkoutKey: `${scope}:${randomBytes(8).toString('hex')}`,
    }));

    try {
        // All of them settle before anything is removed, so no clone still writes into a folder
        // that is being deleted.
        const results = await Promise.allSettled(
            checkouts.map((checkout) => gitFacade.cloneOrPull(checkout, options)),
        );
        const dirs = results.map((result) => {
            if (result.status === 'rejected') {
                throw result.reason;
            }
            return result.value;
        });

        return await use(dirs);
    } finally {
        for (const { owner, repo, checkoutKey } of checkouts) {
            try {
                await gitFacade.removeLocalDir(options.providerId, owner, repo, checkoutKey);
            } catch (error) {
                logger.warn(
                    `Could not remove the working copy of ${owner}/${repo} (${checkoutKey}): ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }
    }
}
