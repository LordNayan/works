import { expect, it } from 'vitest';
import { WORK_SI_MODEL } from '@ever-works/contracts';
import { releaseChanges } from './WorkSiReleaseChanges';

const status = {
    revision: 3,
    origin: 'https://directory.example.com',
    model: WORK_SI_MODEL,
    profiles: [],
    requestLimit: 10,
    release: {
        id: 'release',
        sourceCount: 3,
        activatedAt: '2026-01-01',
        profile: 'self',
        remaining: 10,
        public: true,
    },
} as const;
const preview = {
    digest: 'candidate',
    sources: [],
    comparison: { revision: 3, releaseId: 'release', changed: ['timer'], retained: ['clock'] },
};

it('counts removals for excluded records and records that no longer appear', () => {
    const scope = { ...status, profiles: [] };
    const plan = releaseChanges(scope, preview, ['clock', 'new']);
    expect(plan).toMatchObject({ counts: { retained: 1, changed: 0, added: 1, removed: 2 } });
    expect(releaseChanges(scope, preview, ['clock', 'new', 'timer'])).toMatchObject({
        counts: { retained: 1, changed: 1, added: 1, removed: 1 },
    });
});

it('blocks a stale preview and accepts an earlier API without a comparison', () => {
    const scope = { ...status, profiles: [] };
    expect(releaseChanges({ ...scope, revision: 4 }, preview, [])).toBe('stale');
    expect(releaseChanges({ ...scope, release: undefined }, preview, [])).toBe('stale');
    expect(releaseChanges(scope, { digest: 'legacy', sources: [] }, [])).toBeUndefined();
});
