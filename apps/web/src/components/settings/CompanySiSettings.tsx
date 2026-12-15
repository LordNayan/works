'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { CompanySiCatalog } from './CompanySiCatalog';
import { getCompanyModel, setCompanyModel, askCompanySi } from '@/app/actions/dashboard/company-si';

type Model = Awaited<ReturnType<typeof getCompanyModel>>;
type Reply = Awaited<ReturnType<typeof askCompanySi>>;
type Action = 'read' | 'configure' | 'consult';

export function CompanySiSettings({ orgId }: { orgId: string }) {
    const t = useTranslations('organizations.settings.companySi');
    const id = useId();
    const [model, setModel] = useState<Model>();
    const [selected, setSelected] = useState('');
    const [question, setQuestion] = useState('');
    const [reply, setReply] = useState<Reply>();
    const [busy, setBusy] = useState<Action>();
    const [error, setError] = useState<Action>();
    const [saved, setSaved] = useState(false);
    const [confirmed, setConfirmed] = useState(false);
    async function run(action: Action) {
        setError(undefined);
        setSaved(false);
        setBusy(action);
        setReply(undefined);
        try {
            if (action === 'consult') {
                setReply(await askCompanySi(orgId, question));
                return;
            }
            if (action === 'configure' && (!model || !confirmed)) return;
            const update =
                action === 'configure' && model
                    ? await setCompanyModel(orgId, {
                          revision: model.revision,
                          policy: model.policy,
                          profile: selected || null,
                      })
                    : await getCompanyModel(orgId);
            setModel(update);
            setSelected(update.profile ?? '');
            setSaved(action === 'configure');
        } catch {
            setError(action);
        } finally {
            setBusy(undefined);
            setConfirmed(false);
        }
    }
    return (
        <fieldset
            disabled={Boolean(busy)}
            className="min-w-0 space-y-4 border-t border-card-border pt-5 dark:border-border-secondary-dark"
        >
            <div className="space-y-1">
                <h3 className="font-semibold">{t('title')}</h3>
                <p className="text-sm text-text-muted dark:text-text-muted-dark">
                    {t('description')}
                </p>
            </div>
            <label className="block space-y-2 text-sm font-medium">
                <span>{t('question')}</span>
                <textarea
                    rows={3}
                    className="w-full resize-y rounded-md border border-card-border bg-card p-3 font-normal dark:bg-surface-dark"
                    maxLength={1000}
                    value={question}
                    onChange={(event) => {
                        setQuestion(event.target.value);
                        setReply(undefined);
                    }}
                />
            </label>
            <div className="flex flex-wrap items-center gap-4">
                <Button
                    type="button"
                    disabled={!question.trim()}
                    loading={busy === 'consult'}
                    onClick={() => run('consult')}
                >
                    {t('ask')}
                </Button>
                <button
                    type="button"
                    className="text-sm underline underline-offset-4"
                    onClick={() => run('read')}
                >
                    {t(model ? 'refresh' : 'manage')}
                </button>
            </div>
            {reply && <CompanyAnswer reply={reply} />}
            {model && (
                <div className="space-y-3 text-sm">
                    <label htmlFor={id} className="block font-medium">
                        {t('profile')}
                    </label>
                    <select
                        id={id}
                        className="w-full rounded-md border border-card-border bg-card p-2 dark:bg-surface-dark"
                        value={selected}
                        onChange={(event) => {
                            setSelected(event.target.value);
                            setConfirmed(false);
                            setSaved(false);
                        }}
                    >
                        <option value="">{t('off')}</option>
                        {model.profiles.map((value) => (
                            <option key={value} value={value}>
                                {value}
                            </option>
                        ))}
                    </select>
                    {(model.profile ?? '') !== selected && (
                        <>
                            <label className="flex items-start gap-2">
                                <input
                                    type="checkbox"
                                    className="mt-1"
                                    checked={confirmed}
                                    onChange={(event) => setConfirmed(event.target.checked)}
                                />
                                <span>{t(selected ? 'approve' : 'disconnect')}</span>
                            </label>
                            <Button
                                type="button"
                                disabled={!confirmed}
                                loading={busy === 'configure'}
                                onClick={() => run('configure')}
                            >
                                {t('save')}
                            </Button>
                        </>
                    )}
                </div>
            )}
            {model?.catalog && <CompanySiCatalog key={model.revision} orgId={orgId} />}
            {saved && (
                <p role="status" className="text-sm">
                    {t('saved')}
                </p>
            )}
            <CompanyError error={error} />
        </fieldset>
    );
}

function CompanyError({ error }: { error?: Action }) {
    const t = useTranslations('organizations.settings.companySi');
    if (!error) return null;
    return (
        <p role="alert" className="text-sm">
            {t(error === 'consult' ? 'askError' : 'managementError')}
        </p>
    );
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
