import { describe, expect, it } from 'vitest';
import { readLocaleBundle } from './locale-messages';

/**
 * German copy that read oddly on the page: the footer's version line named the build with
 * the verb "Bauen", and the Work status card said "Bearbeite…", a first-person verb, while
 * a Work was generating.
 */

type Tree = { [key: string]: string | Tree };

function german(path: string): string | Tree | undefined {
    let node: string | Tree | undefined = readLocaleBundle('de') as Tree;
    for (const key of path.split('.')) {
        if (node === undefined || typeof node === 'string') {
            return undefined;
        }
        node = node[key];
    }
    return node;
}

describe('German wording', () => {
    it('names the build in the footer version line with the noun German pages use for a build', () => {
        const buildNoun = german('dashboard.workDetail.appDeploy.history.build');

        expect(buildNoun).toBe('Build');
        expect(german('common.footer.build')).toBe(buildNoun);
    });

    it.each([
        'dashboard.workDetail.statusCard.generating.processing',
        'dashboard.workDetail.statusCard.generating.description',
    ])('says %s in the passive, not as a first-person verb', (path) => {
        const message = german(path);

        expect(typeof message, `${path} is missing from de.json`).toBe('string');
        expect(message).toMatch(/wird verarbeitet…$/i);
        expect(message).not.toMatch(/^Bearbeite\b/);
    });
});
