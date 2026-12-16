import type { WorkSiCandidate, WorkSiSource } from '@ever-works/contracts';
import type { Head } from './store';

/** Only disclose identifiers already present in the new, authorized projection. */
export function compareSources(
    { revision, release }: Pick<Head, 'revision' | 'release'>,
    sources: WorkSiSource[],
): NonNullable<WorkSiCandidate['comparison']> {
    const previous = new Map(release?.sources.map((item) => [item.slug, item]));
    const retained: string[] = [];
    const changed: string[] = [];
    for (const source of sources) {
        const before = previous.get(source.slug);
        if (!before) continue;
        if (before.title === source.title && before.description === source.description)
            retained.push(source.slug);
        else changed.push(source.slug);
    }
    return { revision, releaseId: release?.id, retained, changed };
}
