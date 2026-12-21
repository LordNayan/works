import { WORK_KINDS } from '@ever-works/contracts';

import {
    normalizeCreateWorkKind,
    normalizeRequestedWorkKind,
    requestedWorkKindRefusal,
    USER_SELECTABLE_WORK_KINDS,
} from '../work.entity';

describe('normalizeRequestedWorkKind', () => {
    it('only ever answers a kind the create DTOs accept, or one they refuse with its route', () => {
        const accepted = new Set<string>([
            ...USER_SELECTABLE_WORK_KINDS,
            'default',
            'campaign',
            'project',
        ]);
        for (const kind of [...WORK_KINDS, 'landing', 'LANDING', 'nope', '<b>x</b>', 42, null]) {
            const result = normalizeRequestedWorkKind(kind as string);
            if (result !== undefined) {
                expect(accepted.has(result)).toBe(true);
            }
        }
    });

    it('keeps campaign and project for the DTOs to refuse, and coerces company to default', () => {
        expect(normalizeRequestedWorkKind('campaign')).toBe('campaign');
        expect(normalizeRequestedWorkKind('Project')).toBe('project');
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

describe('requestedWorkKindRefusal', () => {
    it('names the route that creates a campaign or a project Work', () => {
        expect(requestedWorkKindRefusal('campaign')).toBe(
            'kind "campaign" is not created by this endpoint: use POST /api/works/from-campaign-template',
        );
        expect(requestedWorkKindRefusal('project')).toBe(
            'kind "project" is not created by this endpoint: use POST /api/works/projects',
        );
    });

    it('lists the accepted kinds for anything else', () => {
        const generic = `kind must be one of the following values: ${[
            ...USER_SELECTABLE_WORK_KINDS,
            'default',
        ].join(', ')}`;
        for (const kind of ['nope', 'constructor', '__proto__', 42, undefined]) {
            expect(requestedWorkKindRefusal(kind)).toBe(generic);
        }
    });
});
