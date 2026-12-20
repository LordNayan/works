import { describe, expect, it } from 'vitest';
import { newWorkHrefWithPrompt, readNewWorkPrompt } from './new-work-prompt.shared';

function handOver(prompt: string): string {
    return readNewWorkPrompt(new URL(newWorkHrefWithPrompt(prompt), 'http://localhost').hash);
}

describe('the prompt handed to the new-Work form', () => {
    it('opens the AI form with the prompt after the #', () => {
        const url = new URL(newWorkHrefWithPrompt('List vegan restaurants'), 'http://localhost');
        expect(url.pathname).toBe('/works/new');
        expect(url.search).toBe('?mode=ai');
        expect(url.hash).toContain('vegan');
    });

    it.each([
        'C++ & C# tools, 100% free?',
        'First line\nSecond line',
        'レストランを一覧にする'.repeat(400),
    ])('arrives whole', (prompt) => {
        expect(handOver(prompt)).toBe(prompt);
    });

    it.each(['', '#', '#section', '#prompt='])('is empty for %j', (hash) => {
        expect(readNewWorkPrompt(hash)).toBe('');
    });
});
