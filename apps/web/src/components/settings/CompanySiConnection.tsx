'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
    connectCompanyFeed,
    getCompanyConnection,
    reviewCompanyConnection,
    revokeCompanyFeed,
} from '@/app/actions/dashboard/company-si';
import { Button } from '@/components/ui/button';

type Status = Awaited<ReturnType<typeof getCompanyConnection>>;
type Review = Awaited<ReturnType<typeof reviewCompanyConnection>>;
type Handoff = Awaited<ReturnType<typeof connectCompanyFeed>>;
type Action = 'status' | 'review' | 'connect' | 'revoke';

const link = 'text-sm underline underline-offset-4';

export function CompanySiConnection({ orgId }: { orgId: string }) {
    return <Connection key={orgId} orgId={orgId} />;
}

function canRevoke(
    status: Status | undefined,
    confirmed: boolean,
): status is Exclude<Status, { state: 'none' }> {
    return confirmed && !!status && status.state !== 'none';
}

function Connection({ orgId }: { orgId: string }) {
    const t = useTranslations('organizations.settings.companySi.connection');
    const [status, setStatus] = useState<Status>();
    const [review, setReview] = useState<Review>();
    const [handoff, setHandoff] = useState<Handoff>();
    const [allowIdeas, setAllowIdeas] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState<Action>();
    const [failed, setFailed] = useState(false);

    // Drop the one-time value even when confirmation has hidden the transfer panel.
    useEffect(() => {
        if (!handoff) return;
        const timer = setTimeout(
            () =>
                setHandoff((current) =>
                    current?.revision === handoff.revision ? undefined : current,
                ),
            Math.max(0, handoff.expiresAt - Date.now()),
        );
        return () => clearTimeout(timer);
    }, [handoff]);

    function reset() {
        setReview(undefined);
        setAllowIdeas(false);
        setConfirm(false);
    }
    async function refresh() {
        const state = await getCompanyConnection(orgId);
        setStatus(state);
        setHandoff((previous) =>
            state.state === 'pending' && state.revision === previous?.revision
                ? previous
                : undefined,
        );
        reset();
    }
    async function run(action: Action) {
        setBusy(action);
        setFailed(false);
        try {
            if (action === 'status') {
                await refresh();
            } else if (action === 'review') {
                reset();
                setReview(await reviewCompanyConnection(orgId));
            } else if (action === 'connect' && review && status?.state === 'none') {
                const next = await connectCompanyFeed(
                    orgId,
                    review.binding,
                    review.canPropose && allowIdeas,
                );
                setStatus({
                    state: 'pending',
                    revision: next.revision,
                    allowIdeas: next.allowIdeas,
                });
                setHandoff(next);
                reset();
            } else if (action === 'revoke' && canRevoke(status, confirm)) {
                await revokeCompanyFeed(orgId, status.revision);
                setHandoff(undefined);
                setStatus({ state: 'none' });
                reset();
            }
        } catch {
            reset();
            setStatus(undefined);
            setHandoff(undefined);
            setFailed(true);
        } finally {
            setBusy(undefined);
        }
    }

    return (
        <fieldset
            disabled={Boolean(busy)}
            className="min-w-0 space-y-3 border-t border-card-border pt-4 text-sm dark:border-border-secondary-dark"
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-medium">{t('title')}</h4>
                <button type="button" className={link} onClick={() => run('status')}>
                    {t(status || failed ? 'refresh' : 'manage')}
                </button>
            </div>
            {failed && <p role="alert">{t('error')}</p>}
            {!review && status && (
                <ConnectionState status={status} onReview={() => run('review')} />
            )}
            {review && (
                <div className="space-y-3">
                    <div className="space-y-1 border-s-2 border-card-border ps-3 [overflow-wrap:anywhere] dark:border-border-secondary-dark">
                        <p className="font-medium">
                            <bdi dir="ltr">
                                {review.workId} / {review.itemSlug}
                            </bdi>
                        </p>
                        <p dir="auto" className="whitespace-pre-wrap">
                            {review.text}
                        </p>
                    </div>
                    <p>{t('access')}</p>
                    {review.canPropose && (
                        <label className="flex items-start gap-2">
                            <input
                                type="checkbox"
                                className="mt-1"
                                checked={allowIdeas}
                                onChange={(event) => setAllowIdeas(event.currentTarget.checked)}
                            />
                            <span>{t('option')}</span>
                        </label>
                    )}
                    <div className="flex flex-wrap items-center gap-4">
                        <Button
                            type="button"
                            loading={busy === 'connect'}
                            onClick={() => run('connect')}
                        >
                            {t('create')}
                        </Button>
                        <button type="button" className={link} onClick={reset}>
                            {t('keep')}
                        </button>
                    </div>
                </div>
            )}
            {status && status.state !== 'none' && (
                <ActiveConnection
                    status={status}
                    handoff={handoff}
                    busy={busy === 'revoke'}
                    confirm={confirm}
                    setConfirm={setConfirm}
                    revoke={() => run('revoke')}
                />
            )}
        </fieldset>
    );
}

function Transfer({ handoff }: { handoff: Handoff }) {
    const t = useTranslations('organizations.settings.companySi.connection');
    const [state, setState] = useState<'ready' | 'copied' | 'manual' | 'expired'>('ready');
    async function copy() {
        if (Date.now() >= handoff.expiresAt) {
            setState('expired');
            return;
        }
        try {
            await navigator.clipboard.writeText(handoff.code);
            setState(Date.now() < handoff.expiresAt ? 'copied' : 'expired');
        } catch {
            setState(Date.now() < handoff.expiresAt ? 'manual' : 'expired');
        }
    }
    if (state === 'expired') return <p role="status">{t('expired')}</p>;
    return (
        <div className="space-y-2">
            <p>{t('help')}</p>
            <Button type="button" onClick={copy}>
                {t('copy')}
            </Button>
            {state === 'copied' && <p role="status">{t('copied')}</p>}
            {state === 'manual' && (
                <label className="block space-y-1">
                    <span>{t('manual')}</span>
                    <input
                        readOnly
                        dir="ltr"
                        autoComplete="off"
                        spellCheck={false}
                        value={handoff.code}
                        onFocus={(event) => event.currentTarget.select()}
                        className="w-full rounded-md border border-card-border bg-card p-2 font-mono dark:bg-surface-dark"
                    />
                </label>
            )}
        </div>
    );
}

function ConnectionState({ status, onReview }: { status: Status; onReview: () => void }) {
    const t = useTranslations('organizations.settings.companySi.connection');
    return (
        <>
            <div role="status" className="space-y-1">
                <p>{t(status.state)}</p>
                {status.state !== 'none' && <p>{t(status.allowIdeas ? 'ideas' : 'read')}</p>}
            </div>
            {status.state === 'none' && (
                <button type="button" className={link} onClick={() => onReview()}>
                    {t('review')}
                </button>
            )}
        </>
    );
}

function ActiveConnection({
    status,
    handoff,
    busy,
    confirm,
    setConfirm,
    revoke,
}: {
    status: Status;
    handoff: Handoff | undefined;
    busy: boolean;
    confirm: boolean;
    setConfirm: (value: boolean) => void;
    revoke: () => void;
}) {
    const t = useTranslations('organizations.settings.companySi.connection');
    return (
        <div className="space-y-3">
            {status.state === 'pending' && !handoff && !confirm && (
                <p role="status">{t('resume')}</p>
            )}
            {handoff && !confirm && <Transfer key={handoff.revision} handoff={handoff} />}
            {confirm && <p>{t('confirm')}</p>}
            <div className="flex flex-wrap items-center gap-4">
                <Button
                    type="button"
                    variant={confirm ? 'danger' : 'ghost'}
                    loading={busy}
                    onClick={() => (confirm ? revoke() : setConfirm(true))}
                >
                    {t(status.state === 'pending' ? 'cancel' : 'disconnect')}
                </Button>
                {confirm && (
                    <button type="button" className={link} onClick={() => setConfirm(false)}>
                        {t('keep')}
                    </button>
                )}
            </div>
        </div>
    );
}
