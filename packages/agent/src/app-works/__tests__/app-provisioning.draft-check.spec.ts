/**
 * APW-18 T7 (option b) — the provisioning draft check and version 2.
 *
 * `valid` keeps meaning "this can be provisioned", and a version 2 draft cannot be yet (its `spec` stays null until
 * the runtime reads version 2). A version 2 draft without errors is therefore not valid, but its list is not empty:
 * it holds the one reason `newer_version_not_effective`, with the existing sentence, as a state of this installation
 * rather than an error in the file. A version 2 draft with errors lists its errors.
 */
import { describeIssue } from '../../works-config/schema/app-spec.issues';
import { checkAppSpecDraft } from '../app-provisioning.service';

const SWITCH = 'EVER_WORKS_APP_SPEC_V2_ENABLED';

const VERSION_2 =
    'version: 2\nkind: app\nname: notes\nspec:\n    appSpecVersion: 2\n    runtime: { form: container }\n';

/** The same App, with a form the shared rules do not know. */
const VERSION_2_BROKEN =
    'version: 2\nkind: app\nname: notes\nspec:\n    appSpecVersion: 2\n    runtime: { form: 42 }\n';

/** APW-01's minimal version 1 file: a source and nothing else, valid with zero errors. */
const VERSION_1 =
    'version: 2\nkind: app\nspec:\n' +
    '    source: { relation: fork, upstream: { repo: ever-co/notes, defaultBranch: main }, branch: main }\n';

describe('the provisioning draft check (APW-18 T7)', () => {
    const saved = process.env[SWITCH];
    afterEach(() => {
        if (saved === undefined) delete process.env[SWITCH];
        else process.env[SWITCH] = saved;
    });

    describe('with the version 2 reader on', () => {
        beforeEach(() => {
            process.env[SWITCH] = 'true';
        });

        it('gives a version 2 draft without errors valid false, with exactly the one state', () => {
            expect(checkAppSpecDraft(VERSION_2)).toEqual({
                valid: false,
                issues: [
                    {
                        code: 'newer_version_not_effective',
                        path: '',
                        message: describeIssue('newer_version_not_effective', {
                            appSpecVersion: 2,
                            supported: 1,
                        }).message,
                        kind: 'state',
                    },
                ],
            });
        });

        it('lists the errors of a version 2 draft with errors, and no state', () => {
            const verdict = checkAppSpecDraft(VERSION_2_BROKEN);
            expect(verdict.valid).toBe(false);
            expect(verdict.issues.length).toBeGreaterThan(0);
            expect(verdict.issues.every((issue) => issue.kind === undefined)).toBe(true);
            expect(verdict.issues.map((issue) => issue.code)).not.toContain(
                'newer_version_not_effective',
            );
        });
    });

    it('keeps a version 2 draft an error when the reader is off (the version 1 reader refuses it)', () => {
        delete process.env[SWITCH];
        const verdict = checkAppSpecDraft(VERSION_2);
        expect(verdict.valid).toBe(false);
        expect(verdict.issues.map((issue) => [issue.code, issue.kind])).toContainEqual([
            'newer_version_not_effective',
            undefined,
        ]);
    });

    it('keeps a valid version 1 draft valid, with no reason', () => {
        process.env[SWITCH] = 'true';
        expect(checkAppSpecDraft(VERSION_1)).toEqual({ valid: true, issues: [] });
    });
});
