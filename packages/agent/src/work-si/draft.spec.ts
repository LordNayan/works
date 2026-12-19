import { prepareDraft, reviewedDraft } from './draft';

const source = {
    url: 'https://timer.example.com',
    excerpt: 'Timer helps people record working hours. It works offline.',
};
const selection = { name: 'Timer', description: 'Timer helps people record working hours.' };
it('binds draft fields to the submitted source and returns a stable, duplicate-aware receipt', () => {
    const prepared = prepareDraft(source, []);
    const generate = () => reviewedDraft('version', prepared, JSON.stringify(selection));
    const draft = generate();
    expect(draft.item).toEqual({ ...selection, source_url: source.url + '/' });
    expect(source.excerpt.slice(draft.evidence.start, draft.evidence.end)).toBe(
        selection.description,
    );
    expect(generate().receipt).toBe(draft.receipt);
    expect(() => prepareDraft(source, [draft.item])).toThrow('already');
    expect(() =>
        reviewedDraft('r', prepareDraft(source, [{ name: 'timer' }]), JSON.stringify(selection)),
    ).toThrow('already');
});
it('refuses invented features, extra actions, unsafe links and non-public excerpts', () => {
    for (const bad of [
        { url: source.url + '?token=hidden' },
        { url: 'http://example.test' },
        { excerpt: 'Contact the founder at private@example.com for sale.' },
    ]) {
        expect(() => prepareDraft({ ...source, ...bad }, [])).toThrow();
    }
    for (const bad of [
        { name: 'Other' },
        { description: 'Available for free in every country' },
        { publish: true },
        { tools: ['write'] },
    ]) {
        expect(() =>
            reviewedDraft('r', prepareDraft(source, []), JSON.stringify({ ...selection, ...bad })),
        ).toThrow();
    }
});

it('recognizes one JSON code block without accepting trailing prose or hidden actions', () => {
    const extract = (value: string) => reviewedDraft('version', prepareDraft(source, []), value);
    const wrap = (value: object) => '```json\n' + JSON.stringify(value) + '\n```';
    expect(extract(wrap(selection)).item.name).toBe('Timer');
    expect(() => extract('claim\n' + wrap(selection))).toThrow();
    expect(() => extract(wrap(selection) + '\ntrailing')).toThrow();
    expect(() => extract(wrap({ ...selection, tool: 'save' }))).toThrow();
});
