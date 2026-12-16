'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CheckCircle2 } from 'lucide-react';
import type { WorkSiCandidate, WorkSiStatus } from '@ever-works/contracts';
import {
    getWorkSi,
    previewWorkSi,
    publishWorkSi,
    revokeWorkSi,
} from '@/app/actions/dashboard/work-si';
import { Button } from '@/components/ui/button';
import { WorkSiTrainingReview } from './WorkSiTrainingReview';
import { WorkSiReports } from './WorkSiReports';
import { ReleaseChanges, releaseChanges } from './WorkSiReleaseChanges';

type Step = 'status' | 'review' | 'publish' | 'revoke';

function initialProfile(status: WorkSiStatus) {
    return status.release?.profile ?? status.profiles[0]?.id ?? '';
}

export function WorkSiProvisioning({
    workId,
    onRefresh,
}: {
    workId: string;
    onRefresh: () => Promise<void>;
}) {
    const t = useTranslations('dashboard.workDetail.settings.workSi');
    const [status, setStatus] = useState<WorkSiStatus>();
    const [preview, setPreview] = useState<WorkSiCandidate>();
    const [profile, setProfile] = useState('');
    const [selection, setSelection] = useState<string[]>([]);
    const [busy, setBusy] = useState<Step>();
    const [error, setError] = useState(false);
    const [pending, setPending] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [notice, setNotice] = useState<'published' | 'revoked'>();

    async function refresh() {
        const value = await getWorkSi(workId);
        setStatus(value);
        setProfile(initialProfile(value));
        setPreview(undefined);
        setSelection([]);
        setPending(false);
        setConfirm(false);
    }

    async function run(step: Step) {
        setBusy(step);
        setError(false);
        setNotice(undefined);
        try {
            if (step === 'status') return await refresh();
            if (!status) return;
            if (step === 'review') {
                const candidate = await previewWorkSi(workId);
                setPreview(candidate);
                setSelection([]);
                setPending(false);
                setConfirm(false);
                return;
            }
            if (step === 'publish' && preview) {
                const result = await publishWorkSi(workId, {
                    profile,
                    slugs: selection,
                    revision: status.revision,
                    digest: preview.digest,
                });
                if (result.status === 'pending') {
                    setPending(true);
                    return;
                }
                setNotice('published');
            } else if (step === 'revoke' && confirm) {
                await revokeWorkSi(workId, status.revision);
                setNotice('revoked');
            } else return;
            await Promise.all([refresh(), onRefresh()]);
        } catch {
            setError(true);
        } finally {
            setBusy(undefined);
        }
    }

    return (
        <fieldset
            disabled={Boolean(busy)}
            className="min-w-0 space-y-3 rounded-lg border border-card-border p-4 text-sm dark:border-border-secondary-dark"
        >
            <legend className="px-1 font-medium">{t('title')}</legend>
            {!status && (
                <Button type="button" onClick={() => run('status')} loading={busy === 'status'}>
                    {t('manage')}
                </Button>
            )}
            {status && (
                <>
                    <p className="break-all font-medium">{status.model}</p>
                    <p className="break-all text-xs text-text-muted dark:text-slate-400">
                        {status.origin}
                    </p>
                    <ReleaseSummary release={status.release} />
                    <div className="flex flex-wrap gap-3">
                        <Button
                            type="button"
                            onClick={() => run('review')}
                            loading={busy === 'review'}
                        >
                            {t('review')}
                        </Button>
                        {status.release && (
                            <button
                                type="button"
                                className="text-sm underline"
                                onClick={() => setConfirm(!confirm)}
                            >
                                {t(confirm ? 'cancel' : 'revoke')}
                            </button>
                        )}
                    </div>
                    {status.feedbackAvailable && status.release && !confirm && !preview && (
                        <WorkSiReports
                            key={workId + ':' + status.release.id}
                            workId={workId}
                            releaseId={status.release.id}
                        />
                    )}
                    <TrainingOption
                        workId={workId}
                        status={status}
                        confirming={confirm}
                        preview={preview}
                    />
                    {confirm && (
                        <section className="space-y-2">
                            <p>{t('confirmRevoke')}</p>
                            <Button
                                type="button"
                                loading={busy === 'revoke'}
                                onClick={() => run('revoke')}
                            >
                                {t('revokeNow')}
                            </Button>
                        </section>
                    )}
                    {preview && !confirm && (
                        <SourceReview
                            status={status}
                            preview={preview}
                            profile={profile}
                            selection={selection}
                            busy={busy}
                            pending={pending}
                            setSelection={(value) => {
                                setSelection(value);
                                setPending(false);
                            }}
                            chooseProfile={(value) => {
                                setProfile(value);
                                setPending(false);
                            }}
                            publish={() => run('publish')}
                            reload={() => run('status')}
                        />
                    )}
                </>
            )}
            {notice && (
                <p role="status" className="text-xs">
                    {t(notice)}
                </p>
            )}
            {error && (
                <div role="alert" className="text-xs">
                    {t('error')}{' '}
                    <button type="button" className="underline" onClick={() => run('status')}>
                        {t('reload')}
                    </button>
                </div>
            )}
        </fieldset>
    );
}

function ReleaseSummary({ release }: { release: WorkSiStatus['release'] }) {
    const t = useTranslations('dashboard.workDetail.settings.workSi');
    if (!release) return null;
    return (
        <p className="flex items-start gap-2 text-xs">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            {t('active', { count: release.sourceCount, remaining: release.remaining })}
        </p>
    );
}

function SourceReview({
    status,
    preview,
    profile,
    selection,
    busy,
    pending,
    setSelection,
    chooseProfile,
    publish,
    reload,
}: {
    status: WorkSiStatus;
    preview: WorkSiCandidate;
    profile: string;
    selection: string[];
    busy: Step | undefined;
    pending: boolean;
    setSelection: (value: string[]) => void;
    chooseProfile: (value: string) => void;
    publish: () => void;
    reload: () => void;
}) {
    const t = useTranslations('dashboard.workDetail.settings.workSi');
    const id = useId();
    const changes = releaseChanges(status, preview, selection);
    if (changes === 'stale')
        return (
            <p role="alert">
                {t('comparison.stale')}{' '}
                <button type="button" className="underline" onClick={reload}>
                    {t('reload')}
                </button>
            </p>
        );
    return (
        <div className="space-y-3">
            <label htmlFor={id} className="block font-medium">
                {t('profile')}
            </label>
            <select
                id={id}
                className="w-full rounded-md border border-card-border bg-card p-2 dark:bg-surface-dark"
                value={profile}
                onChange={(event) => chooseProfile(event.target.value)}
            >
                {status.profiles.map((item) => (
                    <option key={item.id} value={item.id}>
                        {item.label}
                    </option>
                ))}
            </select>
            <p className="text-xs">{t('approve', { limit: status.requestLimit })}</p>
            {status.discoverable && <p className="text-xs">{t('discoverable')}</p>}
            {preview.sources.length === 0 ? (
                <p>{t('empty')}</p>
            ) : (
                <>
                    <label className="flex items-center gap-2 text-xs">
                        <input
                            type="checkbox"
                            checked={selection.length === preview.sources.length}
                            disabled={preview.sources.length > 2000}
                            onChange={(event) =>
                                setSelection(
                                    event.target.checked
                                        ? preview.sources.map((row) => row.slug)
                                        : [],
                                )
                            }
                        />
                        {t('all', { count: preview.sources.length })}
                    </label>
                    <div className="max-h-64 divide-y divide-card-border overflow-auto rounded-md border border-card-border dark:divide-border-secondary-dark dark:border-border-secondary-dark">
                        {preview.sources.map((item) => (
                            <label
                                key={item.slug}
                                className="flex cursor-pointer items-start gap-2 p-3 text-xs"
                            >
                                <input
                                    type="checkbox"
                                    checked={selection.includes(item.slug)}
                                    onChange={(event) =>
                                        setSelection(
                                            event.target.checked
                                                ? [...selection, item.slug]
                                                : selection.filter((slug) => slug !== item.slug),
                                        )
                                    }
                                />
                                <span className="min-w-0 break-words">
                                    <b>{item.title}</b> · {item.slug}
                                    {changes && status.release && (
                                        <span className="ml-1 font-medium">
                                            {t(`comparison.${changes.state(item.slug)}`)}
                                        </span>
                                    )}
                                    <span className="mt-1 block">{item.description}</span>
                                </span>
                            </label>
                        ))}
                    </div>
                    <ReleaseChanges changes={changes} previous={status.release} profile={profile} />
                    <Button
                        type="button"
                        disabled={!selection.length || !profile || selection.length > 2000}
                        loading={busy === 'publish'}
                        onClick={publish}
                    >
                        {t(pending ? 'check' : 'activate', {
                            count: selection.length,
                        })}
                    </Button>
                </>
            )}
            {pending && <p role="status">{t('pending')}</p>}
        </div>
    );
}

function TrainingOption({
    workId,
    status,
    confirming,
    preview,
}: {
    workId: string;
    status: WorkSiStatus;
    confirming: boolean;
    preview?: WorkSiCandidate;
}) {
    if (!status.trainingAvailable || !status.release?.public || confirming || preview) return null;
    return (
        <WorkSiTrainingReview
            key={workId + ':' + status.release.id}
            workId={workId}
            releaseId={status.release.id}
        />
    );
}
