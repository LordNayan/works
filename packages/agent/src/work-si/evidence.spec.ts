import { retrieve } from './evidence';

const sources = [
    { slug: 'first', title: 'Desk Mode', description: 'Tracks work by project.' },
    { slug: 'second', title: 'Pilot', description: 'Supports offline mode for field teams.' },
    { slug: 'third', title: 'Field', description: 'Work from a browser.' },
];

describe('Directory evidence ranking', () => {
    it('prefers a matching feature over one generic word in a product name', () => {
        const [best] = retrieve('test', 'v1', sources.slice(0, 2), {
            question: 'Does it support offline mode for teams?',
        });
        expect(best.slug).toBe('second');
    });

    it('retains the strong match for an explicitly named product', () => {
        const [best] = retrieve('test', 'v1', sources, {
            question: 'Can Desk Mode work offline for teams?',
        });
        expect(best.slug).toBe('first');
    });

    it('normalizes a single-word name and counts repeated words once', () => {
        const [best] = retrieve('test', 'v1', sources, {
            question: 'Does Ｆｉｅｌｄ support offline offline offline mode?',
        });
        expect(best.slug).toBe('third');
    });
});
