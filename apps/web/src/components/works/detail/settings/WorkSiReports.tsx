'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { WorkSiReport, WorkSiResolution } from '@ever-works/contracts';
import { getWorkSiFeedback, resolveWorkSiFeedback } from '@/app/actions/dashboard/work-si';

export function WorkSiReports({ workId, releaseId }: { workId: string; releaseId: string }) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.feedback');
    const [reports, setReports] = useState<WorkSiReport[]>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<'loadingError' | 'saveError'>();
    async function load() {
        setError(undefined);
        setBusy(true);
        try {
            const response = await getWorkSiFeedback(workId);
            if (response.releaseId !== releaseId) throw new Error('Release changed');
            setReports(response.reports);
        } catch {
            setReports(undefined);
            setError('loadingError');
        } finally {
            setBusy(false);
        }
    }
    async function resolve(id: string, decision: WorkSiResolution) {
        setBusy(true);
        try {
            const result = await resolveWorkSiFeedback(workId, id, decision);
            if (result.decision !== decision) throw new Error('Decision changed');
            await load();
        } catch {
            setError('saveError');
            setReports(undefined);
            setBusy(false);
        }
    }
    return (
        <fieldset disabled={busy} className="min-w-0 space-y-2" aria-busy={busy}>
            <div className="flex flex-wrap gap-3">
                <button type="button" className="underline underline-offset-4" onClick={load}>
                    {t(reports ? 'refresh' : 'queue')}
                </button>
                {reports && (
                    <button type="button" onClick={() => setReports(undefined)}>
                        {t('close')}
                    </button>
                )}
            </div>
            {error && <p role="alert">{t(error)}</p>}
            {reports && (
                <div className="space-y-2">
                    <p className="text-xs text-text-muted dark:text-text-muted-dark">
                        {t('scope')}
                    </p>
                    {reports.length === 0 ? (
                        <p role="status">{t('done')}</p>
                    ) : (
                        <ol
                            className="divide-y divide-card-border dark:divide-border-secondary-dark"
                            aria-label={t('queue')}
                        >
                            {reports.map((report) => (
                                <li key={report.id} className="space-y-1 py-3">
                                    <p className="font-medium">{t(report.reason)}</p>
                                    <p className="break-all text-xs">
                                        {t(report.target)} ·{' '}
                                        {report.sources.join(', ') || t('empty')}
                                    </p>
                                    <div className="flex flex-wrap gap-3">
                                        {(['reviewed', 'dismissed'] as const).map((decision) => (
                                            <button
                                                type="button"
                                                key={decision}
                                                className="py-1 underline underline-offset-4"
                                                onClick={() => resolve(report.id, decision)}
                                            >
                                                {t(decision)}
                                            </button>
                                        ))}
                                    </div>
                                </li>
                            ))}
                        </ol>
                    )}
                </div>
            )}
        </fieldset>
    );
}
