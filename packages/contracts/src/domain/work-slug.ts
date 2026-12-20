import { isAppWorkKind, isRepositoryWorkKind } from './work-kind.js';

/**
 * Longest slug a new Work may have. The slug names the Work's repositories,
 * GitHub caps a repository name at 100 characters, and the longest suffix the
 * platform appends is `-website` (8).
 *
 * Works created before this limit, Works restored by an account import and
 * Works that link an existing repository may have a longer one.
 */
export const WORK_SLUG_MAX_LENGTH = 92;

/**
 * Is a new Work of this kind held to {@link WORK_SLUG_MAX_LENGTH}? Not a
 * Repository Work or an App Work: both link a repository that keeps its own
 * name. No kind is the default kind, which is.
 */
export function isWorkSlugLimitedForKind(kind?: string | null): boolean {
	return !isRepositoryWorkKind(kind) && !isAppWorkKind(kind);
}

/** Is `slug` too long for a new Work? */
export function isWorkSlugTooLong(slug: string): boolean {
	return slug.length > WORK_SLUG_MAX_LENGTH;
}

/** Cut a slug to `max` characters without leaving a trailing hyphen. */
export function truncateWorkSlug(slug: string, max: number = WORK_SLUG_MAX_LENGTH): string {
	if (slug.length <= max) {
		return slug;
	}
	let end = max;
	while (end > 0 && slug[end - 1] === '-') {
		end--;
	}
	return slug.slice(0, end);
}

/**
 * `<slug>-<suffix>`, with the slug cut when needed so that the whole fits in
 * {@link WORK_SLUG_MAX_LENGTH}. The suffix is what makes the slug unique, so it
 * is never cut.
 */
export function workSlugWithSuffix(slug: string, suffix: string | number): string {
	const ending = `-${suffix}`;
	return `${truncateWorkSlug(slug, WORK_SLUG_MAX_LENGTH - ending.length)}${ending}`;
}

/** What a person or an API client reads when the slug they sent is refused. */
export function workSlugTooLongMessage(slug: string): string {
	return (
		`The slug is ${slug.length} characters long; a new Work's slug can have at most ` +
		`${WORK_SLUG_MAX_LENGTH}. Choose a shorter one.`
	);
}
