import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { QuickCreateWorkDto } from './quick-create-work.dto';
import { USER_SELECTABLE_WORK_KINDS } from '../entities/work.entity';

/**
 * `QuickCreateWorkDto.kind`: the onboarding wizard and the home-page hand-off
 * send it. Its description promises that unknown values are coerced to
 * `default`, `company` included. `campaign` and `project` have their own
 * create routes, and a quick-create would make a generated directory and
 * start its generation instead, so they are refused with that route.
 */
const BASE = {
    slug: 'ai-robots',
    name: 'AI robots',
    description: 'A directory of AI robot companies',
    prompt: 'A directory of AI robot companies and their products',
} as const;

/** The global pipe's options (`apps/api/src/main.ts`). */
const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

async function parse(kind: unknown) {
    const dto = plainToInstance(QuickCreateWorkDto, { ...BASE, kind });
    const errors = await validate(dto, PIPE);
    return { kind: dto.kind, errors: errors.filter((error) => error.property === 'kind') };
}

describe('QuickCreateWorkDto.kind', () => {
    it.each(['company', 'no-such-kind'])(
        'coerces %s to default instead of refusing it',
        async (kind) => {
            const result = await parse(kind);
            expect(result.kind).toBe('default');
            expect(result.errors).toHaveLength(0);
        },
    );

    it.each([
        ['campaign', 'POST /api/works/from-campaign-template'],
        ['project', 'POST /api/works/projects'],
    ])('refuses %s with the route that creates it', async (kind, route) => {
        const result = await parse(kind);
        expect(result.errors).toHaveLength(1);
        expect(Object.values(result.errors[0].constraints ?? {})).toEqual([
            `kind "${kind}" is not created by this endpoint: use ${route}`,
        ]);
    });

    it('keeps every catalog kind as sent', async () => {
        for (const kind of USER_SELECTABLE_WORK_KINDS) {
            const result = await parse(kind);
            expect(result.kind).toBe(kind);
            expect(result.errors).toHaveLength(0);
        }
    });

    it('keeps the landing alias and leaves an absent kind absent', async () => {
        expect((await parse('landing')).kind).toBe('landing-page');
        expect((await parse(undefined)).kind).toBeUndefined();
    });
});
