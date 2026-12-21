import { WORK_KINDS } from '@ever-works/contracts';

import {
    normalizeCreateWorkKind,
    normalizeRequestedWorkKind,
    USER_SELECTABLE_WORK_KINDS,
} from '../work.entity';

describe('normalizeRequestedWorkKind', () => {
    it('only ever answers a kind the create DTOs accept', () => {
        const accepted = new Set<string>([...USER_SELECTABLE_WORK_KINDS, 'default']);
        for (const kind of [...WORK_KINDS, 'landing', 'LANDING', 'nope', '<b>x</b>', 42, null]) {
            const result = normalizeRequestedWorkKind(kind as string);
            if (result !== undefined) {
                expect(accepted.has(result)).toBe(true);
            }
        }
    });

    it('coerces the kinds minted by their own flows to default', () => {
        expect(normalizeRequestedWorkKind('campaign')).toBe('default');
        expect(normalizeRequestedWorkKind('project')).toBe('default');
        expect(normalizeRequestedWorkKind('company')).toBe('default');
    });

    it('answers exactly what normalizeCreateWorkKind answers for every catalog kind', () => {
        for (const kind of [
            ...USER_SELECTABLE_WORK_KINDS,
            'default',
            'landing',
            ' Blog ',
            '',
            undefined,
        ]) {
            expect(normalizeRequestedWorkKind(kind)).toBe(normalizeCreateWorkKind(kind));
        }
    });

    it('leaves normalizeCreateWorkKind as it was for programmatic callers', () => {
        expect(normalizeCreateWorkKind('campaign')).toBe('campaign');
        expect(normalizeCreateWorkKind('project')).toBe('project');
    });
});
