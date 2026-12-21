import { describe, expect, it } from 'vitest';
import { WorkMemberRole } from '@/lib/api/enums';
import { scheduledComparisonsSwitch } from './comparison';

describe('scheduledComparisonsSwitch', () => {
    const directory = { kind: 'directory', userRole: WorkMemberRole.EDITOR };

    it('answers the saved value for an editor of a directory Work', () => {
        expect(scheduledComparisonsSwitch({ ...directory, comparisonsEnabled: true })).toBe(true);
        expect(scheduledComparisonsSwitch({ ...directory, comparisonsEnabled: false })).toBe(false);
    });

    it('answers off when an older API does not send the flag', () => {
        expect(scheduledComparisonsSwitch(directory)).toBe(false);
    });

    it('hides the switch when the Work could not be loaded', () => {
        expect(scheduledComparisonsSwitch(null)).toBeNull();
        expect(scheduledComparisonsSwitch(undefined)).toBeNull();
    });

    it('hides the switch from a member who may not edit the Work', () => {
        expect(
            scheduledComparisonsSwitch({ ...directory, userRole: WorkMemberRole.VIEWER }),
        ).toBeNull();
    });

    it.each(['repo', 'app', 'blog'])(
        'hides the switch for a %s Work, which has no comparisons',
        (kind) => {
            expect(scheduledComparisonsSwitch({ ...directory, kind })).toBeNull();
        },
    );
});
