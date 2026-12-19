'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BookOpen, ChevronRight } from 'lucide-react';
import { getWorkConsultation, askWorkConsultation } from '@/app/actions/dashboard/work-si';
import { useDashboardCurrentWork } from '@/lib/hooks/use-dashboard-current-work';
import { useWorkspaceScope } from '@/lib/hooks/use-workspace-scope';
import { useOrganizations } from '@/lib/hooks/use-organizations';
import { useChatPanelVisible } from '@/lib/hooks/use-chat-panel';
import { Button } from '@/components/ui/button';
import { ReportAnswer } from './ReportAnswer';

type View = NonNullable<Awaited<ReturnType<typeof getWorkConsultation>>>;
type Answer = Awaited<ReturnType<typeof askWorkConsultation>>;
type Location = { workId: string; organizationId: string | null; name: string; className: string };

export function WorkParticipant({ className }: { className: string }) {
    const work = useDashboardCurrentWork();
    const scope = useWorkspaceScope();
    const visible = useChatPanelVisible();
    if (!visible || !work || work.pausedAt || !scope) return null;
    const location = {
        workId: work.id,
        name: work.name,
        organizationId: work.organizationId ?? null,
        className,
    };
    if (scope.kind === 'personal') {
        return !location.organizationId ? <Release key={work.id} {...location} /> : null;
    }
    return <OrganizationWork key={scope.slug + ':' + work.id} {...location} slug={scope.slug} />;
}

function OrganizationWork({ slug, ...location }: Location & { slug: string }) {
    const { organizations, isLoading, error } = useOrganizations();
    const matches = organizations.filter((row) => row.slug === slug);
    if (isLoading || error || matches.length !== 1 || matches[0].id !== location.organizationId)
        return null;
    return <Release key={matches[0].id} {...location} />;
}

function Release({ workId, name, organizationId, className }: Location) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.member');
    const [view, setView] = useState<View>();
    const [open, setOpen] = useState(false);
    useEffect(() => {
        let active = true;
        const load = () =>
            getWorkConsultation(workId)
                .then((value) => {
                    if (active)
                        setView(value?.organizationId === organizationId ? value : undefined);
                })
                .catch(() => {
                    if (active) setView(undefined);
                });
        void load();
        const timer = window.setInterval(() => {
            if (open) void load();
        }, 15000);
        const close = () => setOpen(false);
        const hide = () => {
            if (document.hidden) close();
        };
        window.addEventListener('pagehide', close);
        document.addEventListener('visibilitychange', hide);
        return () => {
            active = false;
            window.clearInterval(timer);
            window.removeEventListener('pagehide', close);
            document.removeEventListener('visibilitychange', hide);
        };
    }, [workId, organizationId, open]);
    if (!view || view.organizationId !== organizationId) return null;
    return (
        <>
            <button
                type="button"
                className={className}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                <BookOpen className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{t('title')}</span>
                    <span className="block truncate text-[11px] text-text-muted dark:text-text-muted-dark">
                        {name}
                    </span>
                </span>
                <ChevronRight
                    className={open ? 'size-3.5 rotate-90' : 'size-3.5 rtl:rotate-180'}
                    aria-hidden="true"
                />
            </button>
            {open && (
                <WorkQuestion
                    key={view.releaseId + ':' + view.global}
                    workId={workId}
                    view={view}
                />
            )}
        </>
    );
}

function WorkQuestion({ workId, view }: { workId: string; view: View }) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.member');
    const [question, setQuestion] = useState('');
    const [global, setGlobal] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const [reply, setReply] = useState<Answer>();
    const request = useRef(0);

    function edit(value: string) {
        request.current++;
        setBusy(false);
        setError(false);
        setQuestion(value);
        setReply(undefined);
    }

    async function ask() {
        if (busy || !question.trim()) return;
        const id = ++request.current;
        setBusy(true);
        setError(false);
        setReply(undefined);
        try {
            const result = await askWorkConsultation(
                workId,
                view.releaseId,
                global ? 'global' : 'work',
                question.trim(),
            );
            if (result.work_si_release !== view.releaseId) throw new Error('Release changed');
            if (request.current === id) setReply(result);
        } catch {
            if (request.current === id) setError(true);
        } finally {
            if (request.current === id) setBusy(false);
        }
    }

    return (
        <div className="mx-2 my-3 space-y-3 break-words text-sm">
            <p className="text-text-muted dark:text-text-muted-dark">{t('description')}</p>
            <label className="block space-y-2 font-medium">
                <span>{t('question')}</span>
                <textarea
                    rows={3}
                    className="w-full resize-y rounded-md border border-card-border bg-card p-3 font-normal dark:bg-surface-dark"
                    maxLength={1000}
                    value={question}
                    disabled={busy}
                    autoComplete="off"
                    onChange={(event) => edit(event.target.value)}
                />
            </label>
            {view.global && (
                <label className="flex items-start gap-2">
                    <input
                        type="checkbox"
                        className="mt-1 shrink-0"
                        checked={global}
                        disabled={busy}
                        onChange={(event) => {
                            setGlobal(event.target.checked);
                            edit(question);
                        }}
                    />
                    {t('global')}
                </label>
            )}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    loading={busy}
                    disabled={busy || !question.trim()}
                    onClick={ask}
                >
                    {t(global ? 'both' : 'ask')}
                </Button>
                {question && (
                    <button
                        className="underline underline-offset-4"
                        type="button"
                        onClick={() => edit('')}
                    >
                        {t('clear')}
                    </button>
                )}
            </div>
            {error && <p role="alert">{t('error')}</p>}
            {reply && <CitedAnswer reply={reply} origin={view.origin} />}
            {reply?.feedback && (
                <ReportAnswer key={reply.feedback.nonce} workId={workId} ticket={reply.feedback} />
            )}
        </div>
    );
}

function CitedAnswer({ reply, origin }: { reply: Answer; origin: string }) {
    const t = useTranslations('dashboard.workDetail.settings.workSi.member');
    const sources = reply.claims.filter(
        (row) => /^[a-zA-Z0-9_-]{1,120}$/.test(row.source) && row.path === '/item/' + row.source,
    );
    return (
        <div role="status" className="space-y-2 border-l-2 border-card-border pl-3">
            <p className="whitespace-pre-wrap">{sources.length ? reply.answer : t('empty')}</p>
            {sources.length > 0 && (
                <ul aria-label={t('sources')} className="space-y-1">
                    {sources.map((row) => (
                        <li key={row.source}>
                            <a
                                className="underline underline-offset-4"
                                href={origin + row.path}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                {row.source}
                            </a>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
