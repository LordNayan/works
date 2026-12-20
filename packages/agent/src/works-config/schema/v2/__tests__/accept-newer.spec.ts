/**
 * APW-18 T6 — a newer file accepted as it is read (FR-6, ACC-18-07; lead decision D3, 2026-12-20).
 *
 * With the switch on, a file that declares a version newer than the version 2 reader knows is read with one error,
 * `newer_version_not_effective`. A manager may accept that file: the next reading leaves that one error out, keeps
 * every other problem (the warnings about the blocks it ignores among them), and the file still does not come into
 * force (`spec` stays `null`). The version 1 pipeline never honours an acceptance.
 */
import { validateAppSpecDocument } from '../../app-spec.validate';

const version3 = [
    'kind: app',
    'name: notes',
    'spec:',
    '  appSpecVersion: 3',
    '  runtime:',
    '    form: container',
    '  laterBlock:',
    '    anything: true',
    '',
].join('\n');

const codes = (result: ReturnType<typeof validateAppSpecDocument>) =>
    result.issues.map((issue) => issue.code);

describe('acceptNewer (APW-18 T6)', () => {
    it('without an acceptance, a version 3 file has the one newer-version error and no spec', () => {
        const result = validateAppSpecDocument(version3, { appSpecV2: true });
        expect(codes(result)).toContain('newer_version_not_effective');
        expect(result.status).toBe('invalid');
        expect(result.spec).toBeNull();
        expect(result.newerAccepted).toBeUndefined();
    });

    it('with an acceptance, leaves out only that error, keeps the warnings and still gives no spec', () => {
        const plain = validateAppSpecDocument(version3, { appSpecV2: true });
        const accepted = validateAppSpecDocument(version3, { appSpecV2: true, acceptNewer: true });

        expect(codes(accepted)).not.toContain('newer_version_not_effective');
        expect(codes(accepted)).toEqual(
            codes(plain).filter((code) => code !== 'newer_version_not_effective'),
        );
        expect(accepted.warningCount).toBe(plain.warningCount);
        expect(accepted.errorCount).toBe(plain.errorCount - 1);
        expect(accepted.newerAccepted).toBe(true);
        expect(accepted.spec).toBeNull();
        expect(accepted.appSpecVersion).toBe(3);
        expect(accepted.appSpecV2?.issues.map((issue) => issue.code)).not.toContain(
            'newer_version_not_effective',
        );
    });

    it('never gives an accepted newer file a typed document, even with no other error (the standing rule of plan §1)', () => {
        // Only the newer-version error stands between this file and a clean reading: no unknown block, nothing else.
        const clean = version3.replace(/  laterBlock:\n.*\n/, '');
        const plain = validateAppSpecDocument(clean, { appSpecV2: true });
        expect(codes(plain)).toEqual(['newer_version_not_effective']);
        expect(plain.errorCount).toBe(1);

        const accepted = validateAppSpecDocument(clean, { appSpecV2: true, acceptNewer: true });

        expect(accepted.errorCount).toBe(0);
        expect(accepted.warningCount).toBe(0);
        expect(accepted.newerAccepted).toBe(true);
        // What the GET answers for this file: read and valid, not in force, with no typed document to put in force.
        expect(accepted.status).toBe('valid');
        expect(accepted.spec).toBeNull();
        expect(accepted.appSpecV2?.document).toBeNull();
        expect(accepted.appSpecVersion).toBe(3);
    });

    it('still gives a version 2 file without errors its typed document', () => {
        const version2 = version3
            .replace('appSpecVersion: 3', 'appSpecVersion: 2')
            .replace(/  laterBlock:\n.*\n/, '');
        const result = validateAppSpecDocument(version2, { appSpecV2: true });
        expect(result.errorCount).toBe(0);
        expect(result.appSpecV2?.document).not.toBeNull();
    });

    it('keeps any other error of an accepted file', () => {
        const broken = version3.replace('    form: container', '    form: 7');
        const accepted = validateAppSpecDocument(broken, { appSpecV2: true, acceptNewer: true });
        expect(codes(accepted)).not.toContain('newer_version_not_effective');
        expect(accepted.errorCount).toBeGreaterThan(0);
        expect(accepted.status).toBe('invalid');
    });

    it('marks nothing accepted for a version 2 file, which has no newer-version error', () => {
        const version2 = version3
            .replace('appSpecVersion: 3', 'appSpecVersion: 2')
            .replace(/  laterBlock:\n.*\n/, '');
        const accepted = validateAppSpecDocument(version2, { appSpecV2: true, acceptNewer: true });
        expect(accepted.newerAccepted).toBeUndefined();
        expect(codes(accepted)).not.toContain('newer_version_not_effective');
    });

    it('is ignored with the switch off: the version 1 pipeline keeps the error', () => {
        const result = validateAppSpecDocument(version3, { appSpecV2: false, acceptNewer: true });
        expect(codes(result)).toContain('newer_version_not_effective');
        expect(result.newerAccepted).toBeUndefined();
        expect(result.appSpecV2).toBeUndefined();
    });
});
