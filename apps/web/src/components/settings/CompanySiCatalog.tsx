'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { previewCompanyCatalog, deliverCompanyCatalog } from '@/app/actions/dashboard/company-si';
import { Button } from '@/components/ui/button';

type Preview = Awaited<ReturnType<typeof previewCompanyCatalog>>;
export function CompanySiCatalog({ orgId }: { orgId: string }) {
    const t = useTranslations('organizations.settings.companySi');
    const [preview, setPreview] = useState<Preview>();
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<'shared' | 'withdrawn' | 'feedError'>();
    async function run(step: 'share' | 'withdraw' | 'confirm') {
        setBusy(true);
        setNotice(undefined);
        try {
            if (step === 'confirm' && preview) {
                const { action, revision, proof } = preview;
                await deliverCompanyCatalog(orgId, { action, revision, proof });
                setPreview(undefined);
                setNotice(action === 'share' ? 'shared' : 'withdrawn');
            } else {
                setPreview(await previewCompanyCatalog(orgId, step === 'withdraw'));
            }
        } catch {
            setPreview(undefined);
            setNotice('feedError');
        } finally {
            setBusy(false);
        }
    }
    return (
        <fieldset
            disabled={busy}
            className="space-y-3 border-t border-card-border pt-4 text-sm dark:border-border-secondary-dark"
        >
            <h4 className="font-medium">{t('catalog')}</h4>
            <div className="flex flex-wrap gap-4">
                <button type="button" className="underline" onClick={() => run('share')}>
                    {t('reviewShare')}
                </button>
                <button type="button" className="underline" onClick={() => run('withdraw')}>
                    {t('reviewWithdrawal')}
                </button>
            </div>
            {preview && (
                <section className="space-y-2 break-words border-l-2 border-card-border pl-3">
                    <p>{t('record', { slug: preview.itemSlug, work: preview.workId })}</p>
                    {preview.text && <blockquote>{preview.text}</blockquote>}
                    <p>{t('audience', { roles: preview.roles.join(', ') })}</p>
                    <p>{t(preview.action === 'share' ? 'shareHelp' : 'withdrawHelp')}</p>
                    <Button type="button" loading={busy} onClick={() => run('confirm')}>
                        {t(preview.action === 'share' ? 'share' : 'withdraw')}
                    </Button>
                </section>
            )}
            {notice && <p role="status">{t(notice)}</p>}
        </fieldset>
    );
}
