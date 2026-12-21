import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { GitFacadeService, type GitFacadeOptions } from '@ever-works/agent/facades';
import type { MarkerFileWriter } from '@ever-works/agent/onboarding';
import { withOwnCheckouts } from '@ever-works/agent/utils';
import { assertRealWriteTarget } from '../common/repo-write-target';
import { parseRepoCoords } from './onboarding.service';

const GIT_PROVIDER_ID = 'github';
const CHECKOUT_SCOPE = 'onboarding:state-marker';

type MarkerFileWrite = Parameters<MarkerFileWriter['writeFile']>[0];

/**
 * Commits the onboarding state marker to the repository a Work was registered from (the one
 * holding `.works/works.yml`) and pushes it with the credential it is given. A marker that
 * already holds the same bytes makes no commit.
 */
@Injectable()
export class OnboardingMarkerFileWriter implements MarkerFileWriter {
    constructor(private readonly gitFacade: GitFacadeService) {}

    async writeFile(args: MarkerFileWrite): Promise<void> {
        const coords = parseRepoCoords(args.repoUrl);
        if (!coords) {
            throw new Error('The state marker repository is not a GitHub repository.');
        }
        assertPlainRelativePath(args.path);
        const clone = {
            owner: coords.owner,
            repo: coords.repo,
            branch: args.branch,
            expectExisting: true,
        };
        const gitOptions: GitFacadeOptions = { providerId: GIT_PROVIDER_ID, token: args.token };
        await withOwnCheckouts(this.gitFacade, CHECKOUT_SCOPE, [clone], gitOptions, ([dir]) =>
            this.commitMarker(dir, coords, args, gitOptions),
        );
    }

    private async commitMarker(
        dir: string,
        coords: { owner: string; repo: string },
        args: MarkerFileWrite,
        gitOptions: GitFacadeOptions,
    ): Promise<void> {
        // The repository belongs to whoever registered it, so a link committed in it is refused
        // rather than written through.
        await assertRealWriteTarget('stateMarker', dir, args.path);
        const target = join(dir, args.path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, args.contents, 'utf8');
        await this.gitFacade.add(GIT_PROVIDER_ID, dir, args.path);
        const changes = await this.gitFacade.getStatus(GIT_PROVIDER_ID, dir);
        const markerChanged = changes.some((change) => change.path === args.path);
        if (!markerChanged) {
            return;
        }
        await this.gitFacade.commit(GIT_PROVIDER_ID, dir, args.commitMessage);
        // Named, so the push goes to the URL computed for the repository, never one read from
        // the checkout's config.
        await this.gitFacade.push({ dir, owner: coords.owner, repo: coords.repo }, gitOptions);
    }
}

function assertPlainRelativePath(path: string): void {
    const segments = path.split('/');
    const hasUnsafeSegment = segments.some(
        (segment) => segment === '' || segment === '.' || segment === '..',
    );
    const hasBackslash = path.includes('\\');
    if (hasUnsafeSegment || hasBackslash) {
        throw new Error(`The state marker path ${JSON.stringify(path)} is not a plain path.`);
    }
}
