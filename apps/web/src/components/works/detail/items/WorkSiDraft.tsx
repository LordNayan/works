'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { draftWorkSiItem } from '@/app/actions/dashboard/work-si';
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
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const [draft, setDraft] = useState<Draft>();
    async function generate() {
        setBusy(true);
        setError(false);
        setDraft(undefined);
        try {
            setDraft(await draftWorkSiItem(workId, url, excerpt));
        } catch {
            setError(true);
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
                    }}
                />
            </label>
            <Button
                type="button"
                disabled={disabled || !url || excerpt.trim().length < 30}
                loading={busy}
                onClick={generate}
            >
                {t('draftAction')}
            </Button>
            {error && <p role="alert">{t('draftError')}</p>}
            {draft && (
                <section className="space-y-2 break-words rounded-md border border-card-border p-3">
                    <strong>{draft.item.name}</strong>
                    <p>{draft.item.description}</p>
                    <p className="break-all text-xs text-text-muted">{draft.item.source_url}</p>
                    <Button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                            onApply(draft.item);
                            setDraft(undefined);
                        }}
                    >
                        {t('applyDraft')}
                    </Button>
                </section>
            )}
        </details>
    );
}
