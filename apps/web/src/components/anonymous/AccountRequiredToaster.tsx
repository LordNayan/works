'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useRouter } from '@/i18n/navigation';
import { ACCOUNT_REQUIRED_EVENT } from '@/lib/anonymous/account-required-client';
import type { AccountRequiredAction } from '@/lib/anonymous/account-required';
import { ROUTES } from '@/lib/constants';

/**
 * Shows what a refused browser fetch needs an account for, with the way to save it. Rendered only
 * on a temporary account; one toast per message, so a burst of refused calls does not stack.
 */
export function AccountRequiredToaster() {
    const t = useTranslations('anonymousAccount.required');
    const router = useRouter();

    useEffect(() => {
        const onRefused = (event: Event) => {
            const action = (event as CustomEvent<AccountRequiredAction>).detail;
            toast.error(t(action), {
                id: `account-required-${action}`,
                action: { label: t('save'), onClick: () => router.push(ROUTES.SAVE_ACCOUNT) },
            });
        };
        window.addEventListener(ACCOUNT_REQUIRED_EVENT, onRefused);
        return () => window.removeEventListener(ACCOUNT_REQUIRED_EVENT, onRefused);
    }, [t, router]);

    return null;
}
