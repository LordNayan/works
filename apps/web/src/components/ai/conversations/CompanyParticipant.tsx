'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Building2, ChevronRight } from 'lucide-react';
import { companyConsultationAvailable } from '@/app/actions/dashboard/company-si';
import { useWorkspaceScope } from '@/lib/hooks/use-workspace-scope';
import { useChatPanelVisible } from '@/lib/hooks/use-chat-panel';
import { useOrganizations } from '@/lib/hooks/use-organizations';
import { CompanyConsultation } from './CompanyConsultation';

export function CompanyParticipant({ className }: { className: string }) {
    const scope = useWorkspaceScope();
    const visible = useChatPanelVisible();
    if (!visible || scope?.kind !== 'organization') return null;
    return <Organization key={scope.slug} slug={scope.slug} className={className} />;
}

function Organization({ slug, className }: { slug: string; className: string }) {
    const { organizations, isLoading, error } = useOrganizations();
    const matches = organizations.filter((row) => row.slug === slug);
    if (isLoading || error || matches.length !== 1) return null;
    const org = matches[0];
    return (
        <Member
            key={org.id}
            orgId={org.id}
            name={org.displayName || org.slug}
            className={className}
        />
    );
}

function Member({ orgId, name, className }: { orgId: string; name: string; className: string }) {
    const t = useTranslations('organizations.settings.companySi');
    const [available, setAvailable] = useState(false);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        let active = true;
        void companyConsultationAvailable(orgId)
            .then((ok) => {
                if (active) setAvailable(ok);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [orgId]);
    if (!available) return null;
    return (
        <>
            <button
                type="button"
                className={className}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                <Building2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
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
                <div className="mx-2 my-3">
                    <CompanyConsultation orgId={orgId} />
                </div>
            )}
        </>
    );
}
