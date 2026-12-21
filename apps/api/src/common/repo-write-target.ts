import { lstat, realpath } from 'node:fs/promises';
import { join as joinPath, relative as relativePath, sep as pathSep } from 'node:path';

/**
 * The write-time half of `normalizeRepoPath` (agents module): where `relPath` ACTUALLY
 * lands under `repoRoot`, checked on disk just before the write.
 *
 * Refuses a path through any symbolic link (or Windows junction) that already
 * exists in the checkout — a repository can commit `docs -> .git` or
 * `docs -> /`, and `writeFile('docs/config')` follows it. Then resolves the
 * deepest part of the path that exists and refuses it if it is outside the
 * checkout or inside `.git`: that catches every alias the text check cannot
 * see, such as a Windows short name (`GIT~1/config` writes `.git/config`).
 * Reproduced on an NTFS volume with short names enabled.
 *
 * Parts of the path that do not exist yet are created as plain directories by
 * the caller's `mkdir`, so they cannot alias anything. The Work's commit slot
 * is held for the whole write, so nothing else changes the checkout between
 * this check and the write.
 */
export async function assertRealWriteTarget(
    tool: string,
    repoRoot: string,
    relPath: string,
): Promise<void> {
    const refuse = (why: string): never => {
        throw new Error(
            `${tool}: file path ${JSON.stringify(relPath)} ${why} — refusing to write.`,
        );
    };
    let cursor = repoRoot;
    let deepest = repoRoot;
    for (const segment of relPath.split('/')) {
        cursor = joinPath(cursor, segment);
        let isLink: boolean;
        try {
            isLink = (await lstat(cursor)).isSymbolicLink();
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (code === 'ENOENT' || code === 'ENOTDIR') break;
            throw err;
        }
        if (isLink) refuse('goes through a symbolic link in the repository');
        deepest = cursor;
    }
    const inside = relativePath(await realpath(repoRoot), await realpath(deepest));
    if (inside === '..' || inside.startsWith(`..${pathSep}`) || /^[A-Za-z]:|^[\\/]/.test(inside)) {
        refuse('resolves outside the repo directory');
    }
    if (inside.split(pathSep).some((segment) => segment.toLowerCase() === '.git')) {
        refuse('resolves inside .git');
    }
}
