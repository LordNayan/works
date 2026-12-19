'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
    DIRECTORY_CHAT_CONNECTIONS,
    isDirectoryChatEndpoint,
    type DirectoryChatConfig,
    type DirectoryChatEditor,
} from '@ever-works/contracts';
import { getWebsiteSettings, updateWebsiteSettings } from '@/app/actions/dashboard/works';
import {
    Accordion,
    AccordionContent,
    AccordionItem,
    AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DirectoryChatPosition } from './DirectoryChatPosition';
import { WorkSiProvisioning } from './WorkSiProvisioning';

type Draft = DirectoryChatEditor['config'];
const hint = 'text-xs text-text-muted dark:text-slate-400';

function customEndpoint(draft: Draft) {
    return draft.connection === 'custom' ? draft.endpoint?.trim() : undefined;
}

function hasChanges(draft: Draft, saved: DirectoryChatEditor) {
    const { config } = saved;
    return (
        draft.enabled !== config.enabled ||
        draft.connection !== config.connection ||
        draft.position !== config.position ||
        customEndpoint(draft) !== config.endpoint ||
        (draft.connection === 'work-si' && saved.needsReconnect)
    );
}

function canPublish(draft: Draft, saved: DirectoryChatEditor) {
    if (draft.enabled !== true) return draft.enabled === false;
    switch (draft.connection) {
        case 'work-si':
            return Boolean(saved.workSiEndpoint);
        case 'custom':
            return isDirectoryChatEndpoint(customEndpoint(draft));
        case 'template':
            return saved.template === 'classic';
    }
}

function ConnectionFields({
    draft,
    saved,
    change,
}: {
    draft: Draft;
    saved: DirectoryChatEditor;
    change: (patch: Partial<Draft>) => void;
}) {
    const t = useTranslations('dashboard.workDetail.settings.directoryChat');
    const id = useId();
    const hostedText = useTranslations('dashboard.workDetail.settings.workSi');
    const { connection } = draft;
    const classic = saved.template === 'classic';
    const endpoint = customEndpoint(draft);
    const error = isDirectoryChatEndpoint(endpoint)
        ? undefined
        : t(endpoint ? 'invalid' : 'required');
    return (
        <div className="space-y-2">
            <label htmlFor={id} className="block font-medium">
                {t('connection')}
            </label>
            <select
                className="w-full rounded-md border border-card-border bg-card px-3 py-2 text-sm dark:border-border-secondary-dark dark:bg-surface-dark"
                id={id}
                value={connection}
                onChange={(event) =>
                    change({
                        connection: event.target.value as DirectoryChatConfig['connection'],
                    })
                }
            >
                {DIRECTORY_CHAT_CONNECTIONS.filter((key) => classic || key !== 'template').map(
                    (key) => (
                        <option key={key} value={key}>
                            {t(key)}
                        </option>
                    ),
                )}
            </select>
            {connection === 'work-si' && (
                <div className={hint} role="status">
                    {!saved.workSiEndpoint ? (
                        saved.hosted ? (
                            hostedText('readyHint')
                        ) : (
                            t('unavailable')
                        )
                    ) : (
                        <>
                            {saved.needsReconnect ? t('changed') : t('available')}
                            <code className="mt-1 block break-all">{saved.workSiEndpoint}</code>
                        </>
                    )}
                </div>
            )}
            {connection === 'template' && <p className={hint}>{t('nativeHelp')}</p>}
            {connection === 'custom' && (
                <Input
                    label={t('endpoint')}
                    value={draft.endpoint ?? ''}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={2048}
                    placeholder="/api/work-si/ask"
                    onChange={(event) => change({ endpoint: event.target.value })}
                    helperText={t('endpointHelp')}
                    required
                    aria-invalid={Boolean(error)}
                    error={error}
                />
            )}
        </div>
    );
}

function ChatEditor({ workId, initial }: { workId: string; initial: DirectoryChatEditor }) {
    const t = useTranslations('dashboard.workDetail.settings.directoryChat');
    const id = useId();
    const [saved, setSaved] = useState(initial);
    const [draft, setDraft] = useState<Draft>(initial.config);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const { enabled, connection, position } = draft;
    const endpoint = customEndpoint(draft);
    const classic = saved.template === 'classic';
    const canSave = !saving && hasChanges(draft, saved) && canPublish(draft, saved);

    async function refreshEndpoint() {
        const response = await getWebsiteSettings(workId);
        const editor = response.data?.directoryChat;
        if (!response.success || !editor) throw new Error('Failed to refresh Work SI');
        setSaved(editor);
    }

    function change(patch: Partial<Draft>) {
        setFailed(false);
        setDraft((current) => ({ ...current, ...patch }));
    }

    async function save() {
        if (!canSave || enabled === undefined) return;
        const config: DirectoryChatConfig = {
            enabled,
            position,
            connection,
            ...(isDirectoryChatEndpoint(endpoint) ? { endpoint } : {}),
        };
        setSaving(true);
        setFailed(false);
        try {
            const result = await updateWebsiteSettings(workId, { aiChat: config });
            if (!result.success) {
                setFailed(true);
                return;
            }
            setSaved({ ...saved, config, needsReconnect: false });
            setDraft(config);
            toast.success(t('saved'));
        } catch {
            setFailed(true);
        } finally {
            setSaving(false);
        }
    }

    return (
        <fieldset
            disabled={saving}
            className="min-w-0 space-y-5 text-sm text-text dark:text-text-dark"
        >
            <fieldset className="flex items-center gap-4">
                <legend className="float-left mr-auto font-medium">{t('visibility')}</legend>
                {[true, false].map((value) => (
                    <label className="flex cursor-pointer items-center gap-2" key={String(value)}>
                        <input
                            type="radio"
                            name={id}
                            checked={enabled === value}
                            onChange={() => change({ enabled: value })}
                            className="accent-primary-600"
                        />
                        {t(value ? 'on' : 'off')}
                    </label>
                ))}
            </fieldset>

            {enabled === undefined && <p className={hint}>{t('inherit')}</p>}
            {enabled === false && <p className={hint}>{t('offHelp')}</p>}
            {saved.hosted && <WorkSiProvisioning workId={workId} onRefresh={refreshEndpoint} />}
            {enabled && (
                <>
                    <ConnectionFields draft={draft} saved={saved} change={change} />
                    <DirectoryChatPosition
                        classic={classic}
                        value={position}
                        onChange={(position) => change({ position })}
                    />
                </>
            )}
            {failed && (
                <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                    {t('saveFailed')}
                </p>
            )}
            <div className="flex justify-end">
                <Button
                    type="button"
                    className="text-sm"
                    onClick={save}
                    disabled={!canSave}
                    loading={saving}
                >
                    {t('save')}
                </Button>
            </div>
        </fieldset>
    );
}

export function DirectoryChatSettings({ workId }: { workId: string }) {
    const t = useTranslations('dashboard.workDetail.settings.directoryChat');
    const [open, setOpen] = useState(false);
    const [state, setState] = useState<
        'idle' | 'loading' | 'error' | 'unsupported' | DirectoryChatEditor
    >('idle');

    async function load() {
        setState('loading');
        try {
            const result = await getWebsiteSettings(workId);
            const editor = result.success ? result.data?.directoryChat : undefined;
            setState(editor === null ? 'unsupported' : (editor ?? 'error'));
        } catch {
            setState('error');
        }
    }

    return (
        <Accordion
            type="single"
            collapsible
            onValueChange={(value) => {
                setOpen(Boolean(value));
                if (value && state === 'idle') void load();
            }}
        >
            <AccordionItem
                value="directory-chat"
                className="overflow-hidden rounded-lg border border-card-border bg-card dark:border-border-secondary-dark dark:bg-card-primary-dark/30"
            >
                <AccordionTrigger className="px-5 py-3.5 hover:bg-surface/50 hover:no-underline dark:hover:bg-surface-dark/50">
                    <span className="text-left">
                        <span className="block text-sm font-semibold text-text dark:text-text-dark">
                            {t('title')}
                        </span>
                        <span className={`mt-0.5 block font-normal ${hint}`}>{t('subtitle')}</span>
                    </span>
                </AccordionTrigger>
                <AccordionContent className="px-5 pb-4 pt-2" forceMount hidden={!open}>
                    {state === 'loading' && (
                        <Loader2 role="status" className="mx-auto my-6 size-6 animate-spin" />
                    )}
                    {state === 'error' && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p role="alert">{t('loadFailed')}</p>
                            <Button type="button" onClick={load}>
                                {t('retry')}
                            </Button>
                        </div>
                    )}
                    {state === 'unsupported' && <p className={hint}>{t('unsupported')}</p>}
                    {typeof state === 'object' && <ChatEditor workId={workId} initial={state} />}
                </AccordionContent>
            </AccordionItem>
        </Accordion>
    );
}
