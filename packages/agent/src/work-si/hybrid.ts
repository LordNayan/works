import type { WorkSiSource } from '@ever-works/contracts';

export type RetrievalMode = 'lexical' | 'hybrid';

interface Match {
    source: WorkSiSource;
    score: number;
}

// Binary character trigram vectors. No network, background index or shared
// query cache. Work from the already authorized projection on each request.
function vector(text: string) {
    const grams = new Set<string>();
    const words =
        text
            .normalize('NFKC')
            .toLowerCase()
            .match(/[\p{L}\p{N}]+/gu) ?? [];
    for (const word of words) {
        const points = Array.from(word);
        if (points.length < 4) continue;
        for (let i = 2; i < points.length; i++) {
            grams.add(points[i - 2] + points[i - 1] + points[i]);
        }
    }
    return grams;
}

function similarity(needle: Set<string>, text: string) {
    const gramSet = vector(text);
    if (!gramSet.size || !needle.size) return 0;
    let overlap = 0;
    for (const gram of gramSet) if (needle.has(gram)) overlap++;
    return overlap / Math.sqrt(needle.size * gramSet.size);
}

function reciprocalRanks(matches: Match[]) {
    const ranks = new Map<string, number>();
    let rank = 0;
    let previous = -1;
    for (const [i, { source, score }] of matches.entries()) {
        if (score <= 0) break;
        if (score !== previous) rank = i + 1;
        ranks.set(source.slug, 1 / (60 + rank));
        previous = score;
    }
    return ranks;
}

/** Fuse lexical and local similarity ranks by approved slug. Never add documents. */
export function hybridRank(lexical: Match[], question: string) {
    const query = vector(question);
    if (!query.size || lexical.length < 2) return lexical;
    const matches = lexical
        .map(({ source }) => ({
            source,
            score: similarity(query, source.title + ' ' + source.description),
        }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);
    if (!matches.length) return lexical;
    const exact = reciprocalRanks(lexical);
    const similar = reciprocalRanks(matches);
    const fused = (hit: Match) =>
        (exact.get(hit.source.slug) ?? 0) + (similar.get(hit.source.slug) ?? 0);
    // Keep an explicit product-name match ahead of approximate suggestions.
    const normalized = (text: string) =>
        (
            text
                .normalize('NFKC')
                .toLowerCase()
                .match(/[\p{L}\p{N}]+/gu) ?? []
        ).join(' ');
    const text = ' ' + normalized(question) + ' ';
    const named = new Set(
        lexical
            .filter(({ source }) => {
                const title = normalized(source.title);
                return title && text.includes(' ' + title + ' ');
            })
            .map(({ source }) => source.slug),
    );
    return lexical
        .slice()
        .sort(
            (a, b) =>
                Number(named.has(b.source.slug)) - Number(named.has(a.source.slug)) ||
                fused(b) - fused(a),
        );
}
