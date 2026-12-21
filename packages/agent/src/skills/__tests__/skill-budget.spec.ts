import { fitSkillsToTokenBudget } from '../skill-budget';

function skill(slug: string, priority: number, chars: number) {
    return { slug, priority, body: 'x'.repeat(chars) };
}

describe('fitSkillsToTokenBudget', () => {
    it('keeps every skill, in priority order, when they all fit', () => {
        const fit = fitSkillsToTokenBudget([skill('b', 20, 40), skill('a', 10, 40)], 100);

        expect(fit.kept.map((s) => s.slug)).toEqual(['a', 'b']);
        expect(fit.dropped).toEqual([]);
    });

    it('drops a skill whole once it would cross the cap, and still keeps a smaller one after it', () => {
        // 40 chars = 10 tokens, 400 chars = 100 tokens, 80 chars = 20 tokens.
        const fit = fitSkillsToTokenBudget(
            [skill('first', 1, 40), skill('huge', 2, 400), skill('small', 3, 80)],
            50,
        );

        expect(fit.kept.map((s) => s.slug)).toEqual(['first', 'small']);
        expect(fit.dropped).toEqual([
            { skill: expect.objectContaining({ slug: 'huge' }), skillTokens: 100, usedTokens: 10 },
        ]);
    });

    it('keeps a skill that lands exactly on the cap', () => {
        const fit = fitSkillsToTokenBudget([skill('exact', 1, 200)], 50);

        expect(fit.kept.map((s) => s.slug)).toEqual(['exact']);
    });

    it('does not reorder the array it was given', () => {
        const input = [skill('late', 9, 4), skill('early', 1, 4)];

        fitSkillsToTokenBudget(input, 100);

        expect(input.map((s) => s.slug)).toEqual(['late', 'early']);
    });
});
