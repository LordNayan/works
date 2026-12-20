import { describe, it, expect } from 'vitest';
import {
	WORK_KINDS,
	WORK_SLUG_MAX_LENGTH,
	isWorkSlugLimitedForKind,
	isWorkSlugTooLong,
	truncateWorkSlug,
	workSlugTooLongMessage,
	workSlugWithSuffix
} from '../index.js';

const GITHUB_REPOSITORY_NAME_MAX_LENGTH = 100;

describe('WORK_SLUG_MAX_LENGTH', () => {
	it('leaves room for the longest repository suffix in a GitHub repository name', () => {
		const longest = `${'a'.repeat(WORK_SLUG_MAX_LENGTH)}-website`;
		expect(longest).toHaveLength(GITHUB_REPOSITORY_NAME_MAX_LENGTH);
	});

	it('flags a slug one character past the limit, not one at it', () => {
		expect(isWorkSlugTooLong('a'.repeat(WORK_SLUG_MAX_LENGTH))).toBe(false);
		expect(isWorkSlugTooLong('a'.repeat(WORK_SLUG_MAX_LENGTH + 1))).toBe(true);
	});

	it('names the limit and the length it got in the refusal', () => {
		const message = workSlugTooLongMessage('a'.repeat(120));
		expect(message).toContain('92');
		expect(message).toContain('120');
	});
});

describe('isWorkSlugLimitedForKind', () => {
	it('exempts exactly the two kinds that link an existing repository', () => {
		const exempt = WORK_KINDS.filter((kind) => !isWorkSlugLimitedForKind(kind));
		expect([...exempt].sort()).toEqual(['app', 'repo']);
	});

	it.each([undefined, null, '', 'something-new'])('holds %j to the limit, like the default kind', (kind) => {
		expect(isWorkSlugLimitedForKind(kind)).toBe(true);
	});
});

describe('truncateWorkSlug', () => {
	it('returns a slug that fits unchanged', () => {
		expect(truncateWorkSlug('ai-tools')).toBe('ai-tools');
		const atLimit = 'a'.repeat(WORK_SLUG_MAX_LENGTH);
		expect(truncateWorkSlug(atLimit)).toBe(atLimit);
	});

	it('cuts a long slug to the limit', () => {
		expect(truncateWorkSlug('a'.repeat(200))).toHaveLength(WORK_SLUG_MAX_LENGTH);
	});

	it('leaves no trailing hyphen when the cut falls on one', () => {
		const slug = `${'a'.repeat(WORK_SLUG_MAX_LENGTH - 1)}-b`;
		expect(truncateWorkSlug(slug)).toBe('a'.repeat(WORK_SLUG_MAX_LENGTH - 1));
	});
});

describe('workSlugWithSuffix', () => {
	it('appends the suffix to a short slug as it is', () => {
		expect(workSlugWithSuffix('ai-tools', 2)).toBe('ai-tools-2');
	});

	it('cuts the slug, never the suffix, when the two do not fit', () => {
		const slug = workSlugWithSuffix('a'.repeat(WORK_SLUG_MAX_LENGTH), 'mabc1234');
		expect(slug).toHaveLength(WORK_SLUG_MAX_LENGTH);
		expect(slug.endsWith('a-mabc1234')).toBe(true);
	});

	it('never doubles the hyphen at the cut', () => {
		const slug = workSlugWithSuffix(`${'a'.repeat(89)}-bcd`, 2);
		expect(slug).toBe(`${'a'.repeat(89)}-2`);
	});
});
