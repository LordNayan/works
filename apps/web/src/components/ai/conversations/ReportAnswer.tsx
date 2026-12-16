'use client';
import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { WorkSiFeedbackTicket, WorkSiReportReason } from '@ever-works/contracts';
import { reportWorkSiAnswer } from '@/app/actions/dashboard/work-si';
import { Button } from '@/components/ui/button';

export function ReportAnswer({ workId, ticket }: { workId: string; ticket: WorkSiFeedbackTicket }) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.feedback');
    const group = useId();
    const [reason, setReason] = useState<WorkSiReportReason>();
    const [state, setState] = useState<'ready' | 'busy' | 'sent' | 'error'>('ready');
    async function send() {
        if (!reason || state === 'busy') return;
        setState('busy');
        try {
            const result = await reportWorkSiAnswer(workId, ticket, reason);
            setState(result.submitted ? 'sent' : 'error');
        } catch {
            setState('error');
        }
    }
    if (state === 'sent')
        return (
            <p role="status" className="text-xs">
                {t('sent')}
            </p>
        );
    if (state === 'error') return <p role="alert">{t('error')}</p>;
    return (
        <details className="text-sm">
            <summary className="cursor-pointer underline underline-offset-4">{t('flag')}</summary>
            <fieldset className="mt-2 space-y-2" disabled={state === 'busy'}>
                <legend className="pb-2 text-xs text-text-muted dark:text-text-muted-dark">
                    {t('privacy')}
                </legend>
                {(['incorrect', 'stale', 'citation'] as const).map((value) => (
                    <label key={value} className="flex items-start gap-2">
                        <input
                            className="mt-1 shrink-0"
                            type="radio"
                            name={group}
                            value={value}
                            checked={value === reason}
                            onChange={() => setReason(value)}
                        />
                        {t(value)}
                    </label>
                ))}
                <Button
                    type="button"
                    onClick={send}
                    disabled={!reason || state === 'busy'}
                    loading={state === 'busy'}
                >
                    {t('send')}
                </Button>
            </fieldset>
        </details>
    );
}
