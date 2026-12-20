'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface OffTopicPromptDialogProps {
    open: boolean;
    workName: string;
    onClose: () => void;
    onUpdateAnyway: () => void;
    onCreateNewWork: () => void;
}

export function OffTopicPromptDialog({
    open,
    workName,
    onClose,
    onUpdateAnyway,
    onCreateNewWork,
}: OffTopicPromptDialogProps) {
    const t = useTranslations('dashboard.workDetail.generator');

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>{t('offTopicTitle')}</DialogTitle>
                    <p className="text-sm text-text-secondary dark:text-text-secondary-dark">
                        {t('offTopicDescription', { name: workName })}
                    </p>
                </DialogHeader>
                <DialogFooter className="flex-wrap">
                    <Button type="button" variant="secondary" size="sm" onClick={onUpdateAnyway}>
                        {t('offTopicUpdateAnyway')}
                    </Button>
                    <Button type="button" variant="primary" size="sm" onClick={onCreateNewWork}>
                        {t('offTopicCreateNew')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
