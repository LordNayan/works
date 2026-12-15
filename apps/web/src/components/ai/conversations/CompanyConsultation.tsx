'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { askCompanySi, checkCompanyReply } from '@/app/actions/dashboard/company-si';

type Reply = Awaited<ReturnType<typeof askCompanySi>>;

// This component owns transient text. It never writes to the assistant or agent message stores.
export function CompanyConsultation({ orgId }: { orgId: string }) {
    const t = useTranslations('organizations.settings.companySi');
    const [question, setQuestion] = useState('');
    const [busy, setBusy] = useState(false);
    const [reply, setReply] = useState<Reply>();
    const [error, setError] = useState<'askError' | 'expired'>();
    const sequence = useRef(0);

    const reset = useCallback(() => {
        sequence.current++;
        setBusy(false);
        setReply(undefined);
        setQuestion('');
        setError(undefined);
    }, []);

    useEffect(() => {
        const cancel = () => {
            sequence.current++;
        };
        const hide = () => {
            if (document.hidden) reset();
        };
        document.addEventListener('visibilitychange', hide);
        window.addEventListener('pagehide', reset);
        return () => {
            cancel();
            document.removeEventListener('visibilitychange', hide);
            window.removeEventListener('pagehide', reset);
        };
    }, [reset]);

    const expire = useCallback(() => {
        reset();
        setError('expired');
    }, [reset]);
    useDisplayPermission(orgId, reply?.receipt, expire);

    async function ask() {
        if (busy || !question.trim()) return;
        const request = ++sequence.current;
        setBusy(true);
        setReply(undefined);
        setError(undefined);
        try {
            const result = await askCompanySi(orgId, question.trim());
            if (request !== sequence.current || document.hidden) return;
            if (
                !result.receipt ||
                !Number.isSafeInteger(result.receipt.expiresAt) ||
                result.receipt.expiresAt <= Date.now()
            ) {
                expire();
                return;
            }
            setReply(result);
        } catch {
            if (request === sequence.current) setError('askError');
        } finally {
            if (request === sequence.current) setBusy(false);
        }
    }

    return (
        <div className="min-w-0 space-y-3">
            <p className="text-sm text-text-muted dark:text-text-muted-dark">{t('description')}</p>
            <label className="block space-y-2 text-sm font-medium">
                <span>{t('question')}</span>
                <textarea
                    rows={3}
                    className="w-full resize-y rounded-md border border-card-border bg-card p-3 font-normal dark:bg-surface-dark"
                    maxLength={1000}
                    value={question}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                        setQuestion(event.target.value);
                        setReply(undefined);
                        setError(undefined);
                    }}
                />
            </label>
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    disabled={!question.trim() || busy}
                    loading={busy}
                    onClick={ask}
                >
                    {t('ask')}
                </Button>
                {(question || reply) && (
                    <button
                        className="text-sm underline underline-offset-4"
                        type="button"
                        onClick={reset}
                    >
                        {t('clear')}
                    </button>
                )}
            </div>
            {reply && <CompanyAnswer reply={reply} />}
            {error && (
                <p role="alert" className="text-sm">
                    {t(error)}
                </p>
            )}
        </div>
    );
}

function useDisplayPermission(
    orgId: string,
    receipt: Reply['receipt'] | undefined,
    expire: () => void,
) {
    useEffect(() => {
        if (!receipt) return;
        let active = true;
        let pending = false;
        const deadline = window.setTimeout(
            expire,
            Math.max(0, Math.min(300000, receipt.expiresAt - Date.now())),
        );
        const timer = window.setInterval(async () => {
            if (pending) {
                if (active) expire();
                return;
            }
            pending = true;
            const result = await checkCompanyReply(orgId, receipt).catch(() => undefined);
            pending = false;
            if (active && !result?.current) expire();
        }, 15000);
        return () => {
            active = false;
            window.clearTimeout(deadline);
            window.clearInterval(timer);
        };
    }, [orgId, receipt, expire]);
}

function CompanyAnswer({ reply }: { reply: Reply }) {
    const t = useTranslations('organizations.settings.companySi');
    return (
        <div
            role="status"
            className="space-y-2 break-words border-l-2 border-card-border pl-4 text-sm"
        >
            <p className="whitespace-pre-wrap">{reply.answer || t('noEvidence')}</p>
            {reply.evidence.length > 0 && (
                <ul aria-label={t('sources')} className="space-y-1 text-xs">
                    {reply.evidence.map((row, index) => (
                        <li key={index}>
                            {row.source} · {row.recordId} ·{' '}
                            {new Date(row.observedAt * 1000).toLocaleDateString()}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
