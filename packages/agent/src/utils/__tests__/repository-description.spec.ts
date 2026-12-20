import {
    REPOSITORY_DESCRIPTION_MAX_LENGTH,
    toRepositoryDescription,
} from '../repository-description';

describe('toRepositoryDescription', () => {
    it('leaves a plain sentence as it is', () => {
        expect(toRepositoryDescription('A directory of open source databases')).toBe(
            'A directory of open source databases',
        );
    });

    it('removes Markdown marks and keeps their text', () => {
        const markdown = 'The **best** _tools_, from [our list](https://example.com) and `npm`';
        expect(toRepositoryDescription(markdown)).toBe('The best tools, from our list and npm');
    });

    it('puts headings, lists and paragraphs on one line', () => {
        const markdown = '# AI tools\r\n\r\nFor developers.\n\n- Editors\n- Agents\n';
        expect(toRepositoryDescription(markdown)).toBe(
            'AI tools. For developers. Editors. Agents.',
        );
    });

    it('removes control characters, the C1 range included', () => {
        expect(toRepositoryDescription('AI\u0000 tools\u001b\u007f\u0090 here')).toBe(
            'AI tools here',
        );
    });

    it.each(['\u2028', '\u2029', '\u0085', '\v', '\f', '\t', '\r'])(
        'turns the separator %j into a space',
        (separator) => {
            expect(toRepositoryDescription(`AI${separator}tools`)).toBe('AI tools');
        },
    );

    it('keeps exactly the limit whole', () => {
        const description = 'a'.repeat(REPOSITORY_DESCRIPTION_MAX_LENGTH);
        expect(toRepositoryDescription(description)).toBe(description);
    });

    it('cuts a longer one after a whole word', () => {
        const result = toRepositoryDescription('database '.repeat(60));
        expect(result.length).toBeLessThanOrEqual(REPOSITORY_DESCRIPTION_MAX_LENGTH);
        expect(result).toMatch(/^(database )+database…$/);
    });

    it('never cuts an emoji in half, whatever its position', () => {
        const family = '👨‍👩‍👧‍👦';
        for (let offset = 0; offset < family.length; offset++) {
            const result = toRepositoryDescription('a'.repeat(offset) + family.repeat(60));
            expect(result.length).toBeLessThanOrEqual(REPOSITORY_DESCRIPTION_MAX_LENGTH);
            const families = result.slice(offset, -1);
            expect(families.length % family.length).toBe(0);
            expect(families.replaceAll(family, '')).toBe('');
        }
    });

    it.each([undefined, null, '', '   ', '\n\n'])('answers an empty text for %j', (description) => {
        expect(toRepositoryDescription(description)).toBe('');
    });
});
