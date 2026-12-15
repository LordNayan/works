'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { draftWorkSiItem, reviewWorkSiItem } from '@/app/actions/dashboard/work-si';
import { Button } from '@/components/ui/button';

type Draft = Awaited<ReturnType<typeof draftWorkSiItem>>;

export function WorkSiDraft({
    workId,
    url,
    disabled,
    onApply,
}: {
    workId: string;
    url: string;
    disabled: boolean;
    onApply: (item: Draft['item']) => void;
}) {
    const t = useTranslations('dashboard.workDetail.settings.workSi');
    const [excerpt, setExcerpt] = useState('');
    const [pipeline, setPipeline] = useState<'standard-pipeline' | 'agent-pipeline'>(
        'standard-pipeline',
    );
    const [decisionError, setDecisionError] = useState(false);
    const [rejected, setRejected] = useState(false);
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const [draft, setDraft] = useState<Draft>();
    async function generate() {
        setBusy(true);
        setDecisionError(false);
        setRejected(false);
        setError(false);
        setDraft(undefined);
        try {
            setDraft(await draftWorkSiItem(workId, url, excerpt, pipeline));
        } catch {
            setError(true);
        } finally {
            setBusy(false);
        }
    }
    async function decide(decision: 'accepted' | 'rejected') {
        if (!draft || disabled || busy) return;
        setBusy(true);
        setDecisionError(false);
        try {
            const reply = await reviewWorkSiItem(workId, draft.operation, draft.receipt, decision);
            if (!mounted.current || reply.decision !== decision) return;
            if (decision === 'accepted') onApply(draft.item);
            else setRejected(true);
            setDraft(undefined);
        } catch {
            setDecisionError(true);
        } finally {
            setBusy(false);
        }
    }

    return (
        <details className="space-y-3 text-sm">
            <summary className="cursor-pointer font-medium">{t('draftTitle')}</summary>
            <label className="block space-y-2">
                <span>{t('excerpt')}</span>
                <textarea
                    value={excerpt}
                    rows={4}
                    maxLength={6000}
                    disabled={disabled || busy}
                    className="w-full resize-y rounded-md border border-card-border bg-card p-3 dark:bg-surface-dark"
                    onChange={(event) => {
                        setExcerpt(event.target.value);
                        setDraft(undefined);
                        setError(false);
                        setDecisionError(false);
                        setRejected(false);
                    }}
                />
            </label>
            <label className="flex flex-wrap items-center gap-2">
                <span>{t('pipeline')}</span>
                <select
                    className="min-w-0 max-w-full rounded-md border border-card-border bg-card p-2 dark:bg-surface-dark"
                    disabled={disabled || busy}
                    value={pipeline}
                    onChange={(event) =>
                        setPipeline(
                            event.target.value === 'agent-pipeline'
                                ? 'agent-pipeline'
                                : 'standard-pipeline',
                        )
                    }
                >
                    <option value="standard-pipeline">{t('standard')}</option>
                    <option value="agent-pipeline">{t('agent')}</option>
                </select>
            </label>
            <Button
                type="button"
                disabled={disabled || busy || !url || excerpt.trim().length < 30}
                loading={busy}
                onClick={generate}
            >
                {t('draftAction')}
            </Button>
            {error && <p role="alert">{t('draftError')}</p>}
            {decisionError && <p role="alert">{t('decisionError')}</p>}
            {rejected && <p role="status">{t('rejected')}</p>}
            {draft && (
                <section className="space-y-2 break-words rounded-md border border-card-border p-3">
                    <strong>{draft.item.name}</strong>
                    <p>{draft.item.description}</p>
                    <p className="break-all text-xs text-text-muted">{draft.item.source_url}</p>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            type="button"
                            disabled={disabled || busy}
                            onClick={() => decide('accepted')}
                        >
                            {t('applyDraft')}
                        </Button>
                        <button
                            type="button"
                            className="underline"
                            disabled={disabled || busy}
                            onClick={() => decide('rejected')}
                        >
                            {t('rejectDraft')}
                        </button>
                    </div>
                </section>
            )}
        </details>
    );
}
