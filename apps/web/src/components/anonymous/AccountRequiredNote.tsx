'use client';

import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { useAnonymousAccount } from '@/lib/anonymous/anonymous-account-context';
import type { AccountRequiredAction } from '@/lib/anonymous/account-required';
import { ROUTES } from '@/lib/constants';
import { cn } from '@/lib/utils/cn';

/**
 * Says, next to a control the API refuses to a temporary account, what it needs and where to get
 * it. Renders nothing for everyone else, so a screen can place it unconditionally.
 */
export function AccountRequiredNote({
    action,
    className,
}: {
    action: AccountRequiredAction;
    className?: string;
}) {
    const t = useTranslations('anonymousAccount.required');
    const isTemporary = useAnonymousAccount() !== null;
    if (!isTemporary) return null;

    return (
        <p
            role="note"
            data-testid={`account-required-${action}`}
            className={cn(
                'flex items-start gap-2 rounded-md border border-border dark:border-border-dark p-3 text-sm text-text dark:text-text-dark',
                className,
            )}
        >
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
                {t(action)}{' '}
                <Link
                    href={ROUTES.SAVE_ACCOUNT}
                    className="font-medium text-primary underline-offset-2 hover:underline"
                >
                    {t('save')}
                </Link>
            </span>
        </p>
    );
}
