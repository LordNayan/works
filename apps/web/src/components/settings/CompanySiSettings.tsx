'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { CompanyConsultation } from '../ai/conversations/CompanyConsultation';
import { CompanySiCatalog } from './CompanySiCatalog';
import { CompanySiConnection } from './CompanySiConnection';
import { getCompanyModel, setCompanyModel } from '@/app/actions/dashboard/company-si';

type Model = Awaited<ReturnType<typeof getCompanyModel>>;
type Action = 'read' | 'configure';

export function CompanySiSettings({ orgId }: { orgId: string }) {
    const t = useTranslations('organizations.settings.companySi');
    const id = useId();
    const [model, setModel] = useState<Model>();
    const [selected, setSelected] = useState('');
    const [busy, setBusy] = useState<Action>();
    const [error, setError] = useState<Action>();
    const [saved, setSaved] = useState(false);
    const [confirmed, setConfirmed] = useState(false);
    async function run(action: Action) {
        setError(undefined);
        setSaved(false);
        setBusy(action);
        try {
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
            </div>
            <CompanyConsultation key={orgId + ':' + (model?.revision ?? 'initial')} orgId={orgId} />
            <div className="flex flex-wrap items-center gap-4">
                <button
                    type="button"
                    className="text-sm underline underline-offset-4"
                    onClick={() => run('read')}
                >
                    {t(model ? 'refresh' : 'manage')}
                </button>
            </div>
            {model && (
                <div className="space-y-3 text-sm">
                    <label htmlFor={id} className="block font-medium">
                        {t('profile')}
                    </label>
                    <select
                        id={id}
                        className="w-full rounded-md border border-card-border bg-card p-2 dark:border-border-secondary-dark dark:bg-surface-dark"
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
            {process.env.NEXT_PUBLIC_WORKS_SI_FEED_ENABLED === 'true' && (
                <CompanySiConnection key={orgId} orgId={orgId} />
            )}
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
            {t('managementError')}
        </p>
    );
}
