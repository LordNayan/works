'use client';

import { useTranslations } from 'next-intl';
import type { WorkSiCandidate, WorkSiStatus } from '@ever-works/contracts';

export function releaseChanges(
    status: WorkSiStatus,
    preview: WorkSiCandidate,
    selection: string[],
) {
    const comparison = preview.comparison;
    if (!comparison) return;
    if (comparison.revision !== status.revision || comparison.releaseId !== status.release?.id)
        return 'stale' as const;
    const retained = new Set(comparison.retained);
    const changed = new Set(comparison.changed);
    function state(slug: string) {
        if (retained.has(slug)) return 'retained' as const;
        return changed.has(slug) ? ('changed' as const) : ('added' as const);
    }
    const counts = { retained: 0, changed: 0, added: 0, removed: 0 };
    for (const slug of selection) counts[state(slug)]++;
    counts.removed = (status.release?.sourceCount ?? 0) - counts.retained - counts.changed;
    if (counts.removed < 0) return 'stale' as const;
    return { counts, state };
}

type Changes = ReturnType<typeof releaseChanges>;

export function ReleaseChanges({
    changes,
    previous,
    profile,
}: {
    changes: Changes;
    previous: WorkSiStatus['release'];
    profile: string;
}) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.comparison');
    if (!changes || changes === 'stale' || !previous) return null;
    return (
        <div className="space-y-1 text-xs" aria-live="polite">
            <p className="font-medium">{t('title')}</p>
            <p>{t('summary', changes.counts)}</p>
            {previous.profile !== profile && <p>{t('profile')}</p>}
            {changes.counts.removed > 0 && <p>{t('removeHint')}</p>}
        </div>
    );
}
