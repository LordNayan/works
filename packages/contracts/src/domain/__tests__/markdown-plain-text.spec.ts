import { describe, expect, it } from 'vitest';
import { markdownExcerpt, markdownPlainTextWithin, markdownToPlainText } from '../markdown-plain-text.js';

describe('markdownToPlainText', () => {
	it('keeps the words of a Markdown text and drops its marks', () => {
		expect(markdownToPlainText('## Goal\n\nGrow **signups** with [the page](https://example.com)')).toBe(
			'Goal. Grow signups with the page'
		);
	});
});

describe('markdownPlainTextWithin', () => {
	it('keeps a text of exactly the limit', () => {
		expect(markdownPlainTextWithin('a'.repeat(20), 20)).toBe('a'.repeat(20));
	});

	it('cuts after a whole word, ellipsis included in the limit', () => {
		expect(markdownPlainTextWithin('open source databases', 15)).toBe('open source…');
	});

	it('counts string length, where an excerpt counts what a person sees as one character', () => {
		const families = '👨‍👩‍👧‍👦'.repeat(10);
		expect(markdownExcerpt(families, 10)).toBe(families);
		expect(markdownPlainTextWithin(families, 30)).toBe('👨‍👩‍👧‍👦👨‍👩‍👧‍👦…');
	});
});
