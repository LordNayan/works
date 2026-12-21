'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { setScheduledComparisons } from '@/app/actions/dashboard/comparisons';

interface ScheduledComparisonsToggleProps {
    workId: string;
    initialEnabled: boolean;
}

export function ScheduledComparisonsToggle({
    workId,
    initialEnabled,
}: ScheduledComparisonsToggleProps) {
    const t = useTranslations('dashboard.workDetail.comparisons');
    const [enabled, setEnabled] = useState(initialEnabled);
    const [isSaving, setIsSaving] = useState(false);

    const handleChange = async (next: boolean) => {
        setIsSaving(true);
        try {
            const result = await setScheduledComparisons(workId, next);
            if (!result.success) {
                toast.error(result.error || t('toast.scheduleFailed'));
                return;
            }
            setEnabled(next);
            if (next) {
                toast.success(t('toast.scheduleOn'));
            } else {
                toast.success(t('toast.scheduleOff'));
            }
        } catch {
            toast.error(t('toast.scheduleFailed'));
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border dark:border-border-dark px-4 py-3">
            <div>
                <p className="text-sm font-medium text-text dark:text-text-dark">
                    {t('schedule.label')}
                </p>
                <p className="text-xs text-text-secondary dark:text-text-secondary-dark">
                    {t('schedule.description')}
                </p>
            </div>
            <div className="flex items-center gap-2">
                {isSaving && <Loader2 className="h-4 w-4 animate-spin text-text-muted" />}
                <Switch
                    checked={enabled}
                    onChange={handleChange}
                    disabled={isSaving}
                    className="mt-0"
                    data-testid="scheduled-comparisons-switch"
                />
            </div>
        </div>
    );
}
