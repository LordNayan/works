'use client';

import { useState } from 'react';
import { useTranslations, useFormatter } from 'next-intl';
import type { WorkSiTrainingView } from '@ever-works/contracts';
import { reviewWorkSiTraining, decideWorkSiTraining } from '@/app/actions/dashboard/work-si';
import { Button } from '@/components/ui/button';

type Task = 'review' | 'approve' | 'withdraw';

export function WorkSiTrainingReview({ workId, releaseId }: { workId: string; releaseId: string }) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.training');
    const format = useFormatter();
    const [view, setView] = useState<WorkSiTrainingView>();
    const [selection, setSelection] = useState<string[]>([]);
    const [confirmed, setConfirmed] = useState(false);
    const [busy, setBusy] = useState<Task>();
    const [error, setError] = useState(false);
    const [withdrawn, setWithdrawn] = useState(false);

    async function run(action: Task) {
        setBusy(action);
        setError(false);
        setWithdrawn(false);
        try {
            const result = await (action === 'review' || !view
                ? reviewWorkSiTraining(workId)
                : decideWorkSiTraining(
                      workId,
                      action === 'withdraw'
                          ? { action, revision: view.revision }
                          : {
                                action,
                                revision: view.revision,
                                digest: view.digest,
                                sourceRefs: selection,
                                confirmRights: true,
                            },
                  ));
            if (result.releaseId !== releaseId) throw new Error('Release changed');
            setView(result);
            setWithdrawn(action === 'withdraw');
        } catch {
            setView(undefined);
            setError(true);
        } finally {
            setSelection([]);
            setConfirmed(false);
            setBusy(undefined);
        }
    }

    return (
        <section className="space-y-3 border-t border-card-border pt-3 dark:border-border-secondary-dark">
            <h4 className="font-medium">{t('title')}</h4>
            {!view && (
                <button
                    type="button"
                    className="underline"
                    disabled={Boolean(busy)}
                    onClick={() => run('review')}
                >
                    {t('review')}
                </button>
            )}
            {error && <p role="alert">{t('error')}</p>}
            {withdrawn && <p role="status">{t('withdrawn')}</p>}
            {view && (
                <fieldset className="min-w-0 space-y-3" disabled={Boolean(busy)}>
                    {view.approval ? (
                        <>
                            <p role="status">
                                {t('active', {
                                    count: view.approval.sourceRefs.length,
                                    until: format.dateTime(
                                        new Date(view.approval.expiresAt * 1000),
                                        {
                                            dateStyle: 'medium',
                                            timeStyle: 'short',
                                            timeZone: 'UTC',
                                        },
                                    ),
                                })}
                            </p>
                            <p className="break-all text-xs">
                                {t('receipt', { id: view.approval.consentRef })}
                            </p>
                            {view.progress !== undefined && (
                                <div className="space-y-2 border-y border-card-border py-3 dark:border-border-secondary-dark">
                                    <div
                                        aria-live="polite"
                                        aria-atomic="true"
                                        className="space-y-1"
                                    >
                                        {view.progress ? (
                                            <>
                                                <p className="font-medium">
                                                    {t(`stage.${view.progress.stage}` as const)}
                                                </p>
                                                <p className="text-sm tabular-nums">
                                                    {t('trial', {
                                                        provider: t(
                                                            `provider.${view.progress.provider}` as const,
                                                        ),
                                                        attempt: view.progress.attempt,
                                                    })}
                                                </p>
                                                <p className="text-sm tabular-nums">
                                                    {view.progress.usage
                                                        ? t('measured', {
                                                              units: format.number(
                                                                  view.progress.usage.units,
                                                              ),
                                                              cost: format.number(
                                                                  view.progress.usage.microUsd /
                                                                      1e6,
                                                                  {
                                                                      style: 'currency',
                                                                      currency: 'USD',
                                                                      minimumFractionDigits: 2,
                                                                      maximumFractionDigits: 6,
                                                                  },
                                                              ),
                                                          })
                                                        : t('reserved', {
                                                              units: format.number(
                                                                  view.progress.reservedUnits,
                                                              ),
                                                          })}
                                                </p>
                                                <p className="text-xs">
                                                    {t(
                                                        view.progress.wiped
                                                            ? 'wiped'
                                                            : 'wipePending',
                                                    )}
                                                </p>
                                            </>
                                        ) : (
                                            <p className="text-sm">{t('unavailable')}</p>
                                        )}
                                    </div>
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        loading={busy === 'review'}
                                        onClick={() => run('review')}
                                    >
                                        {t('refresh')}
                                    </Button>
                                </div>
                            )}
                            <p className="text-xs">{t('withdrawHint')}</p>
                            <Button
                                type="button"
                                loading={busy === 'withdraw'}
                                onClick={() => run('withdraw')}
                            >
                                {t('withdraw')}
                            </Button>
                        </>
                    ) : (
                        <p>{t(view.examples.length ? 'help' : 'empty')}</p>
                    )}
                    <div className="max-h-64 space-y-3 overflow-y-auto">
                        {view.examples.map((example) => {
                            const { sourceRef, rightsRef, prompt, answer } = example;
                            const approved = view.approval?.sourceRefs.includes(sourceRef);
                            if (view.approval && !approved) return null;
                            return (
                                <label key={sourceRef} className="flex items-start gap-2">
                                    <input
                                        type="checkbox"
                                        className="mt-1 shrink-0"
                                        disabled={Boolean(view.approval)}
                                        checked={approved || selection.includes(sourceRef)}
                                        onChange={(event) =>
                                            setSelection(
                                                event.target.checked
                                                    ? [...selection, sourceRef]
                                                    : selection.filter((x) => x !== sourceRef),
                                            )
                                        }
                                    />
                                    <span className="min-w-0 break-words">
                                        <b>{prompt}</b>
                                        <span className="block">{answer}</span>
                                        <span className="text-xs text-text-muted dark:text-slate-400">
                                            {t('license', { id: rightsRef })}
                                        </span>
                                    </span>
                                </label>
                            );
                        })}
                    </div>
                    {!view.approval && view.examples.length > 0 && (
                        <>
                            <label className="flex items-start gap-2">
                                <input
                                    type="checkbox"
                                    className="mt-1 shrink-0"
                                    checked={confirmed}
                                    onChange={(event) => setConfirmed(event.target.checked)}
                                />
                                {t('rights')}
                            </label>
                            <Button
                                type="button"
                                loading={busy === 'approve'}
                                disabled={!selection.length || !confirmed}
                                onClick={() => run('approve')}
                            >
                                {t('approve', { count: selection.length })}
                            </Button>
                        </>
                    )}
                </fieldset>
            )}
        </section>
    );
}
