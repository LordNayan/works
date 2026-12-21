'use client';

import { useCallback, useEffect, useId, useState, useTransition, type ReactNode } from 'react';
import { Loader2, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
    chooseIdeaBuildAction,
    getIdeaBuildOptionsAction,
    improveWorkWithIdeaAction,
} from '@/app/actions/dashboard/work-proposals';
import { WorkKindBadge } from '@/components/works/shared/WorkKindBadge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { useRouter } from '@/i18n/navigation';
import type {
    IdeaBuildOptions,
    IdeaBuildPluginOption,
    IdeaBuildTargetOption,
    WorkProposal,
} from '@/lib/api/work-proposals';
import { ROUTES } from '@/lib/constants';
import { cn } from '@/lib/utils/cn';
import { WORK_KIND_PRESENTATION } from '@/lib/work-kinds/catalog';
import type { InitialWorkKind } from '@/lib/work-kinds/chip-values';
import {
    initialSelection,
    isReady,
    newWorkChoices,
    startsFromRepository,
    tickNewlyReady,
    visibleKinds,
    workFormHref,
    type BuildIdeaSelection,
} from './build-idea-choices';

/** Above this many Works the list gets a search field. */
const SEARCH_FROM = 7;

/** Statuses `POST :id/build` accepts; any other Idea is built through the Work form. */
const QUEUEABLE: ReadonlySet<WorkProposal['status']> = new Set(['pending', 'failed']);

type LoadState =
    | { phase: 'loading' }
    | { phase: 'failed'; reason: string | null }
    | { phase: 'ready'; options: IdeaBuildOptions; disabledKinds: ReadonlySet<string> };

const LOADING: LoadState = { phase: 'loading' };

const choiceRow =
    'flex cursor-pointer items-start gap-2.5 rounded-lg border border-border dark:border-border-dark px-3 py-2.5 transition-colors has-checked:border-primary/60 dark:has-checked:border-white/30 has-checked:bg-surface-hover dark:has-checked:bg-surface-hover-dark hover:border-border-hover dark:hover:border-border-hover-dark has-focus-visible:ring-2 has-focus-visible:ring-primary/30';

const mutedText = 'text-xs text-text-muted dark:text-text-muted-dark';

interface BuildIdeaDialogProps {
    idea: Pick<WorkProposal, 'id' | 'title' | 'status'>;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The build was queued. Without it the dialog opens the Idea's page, which follows the build. */
    onQueued?: (idea: WorkProposal) => void;
}

/**
 * What an Idea is built into: a new Work of a chosen type or an existing Work, and
 * the plugins turned on for it.
 *
 * A build only runs on its own where the server says so (`automaticBuilds`).
 * Everywhere else the choices are recorded on the Idea and the person finishes in
 * the Work form, so the dialog is useful with the build executor switched off.
 */
export function BuildIdeaDialog({ idea, open, onOpenChange, onQueued }: BuildIdeaDialogProps) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');
    const router = useRouter();
    const [state, setState] = useState<LoadState>(LOADING);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!open) return;
        let isStale = false;
        const load = async () => {
            const result = await getIdeaBuildOptionsAction(idea.id).catch(() => null);
            if (isStale) return;
            if (!result?.ok) {
                setState({ phase: 'failed', reason: result?.error ?? null });
                return;
            }
            const { options, disabledKinds } = result;
            setState({ phase: 'ready', options, disabledKinds: new Set(disabledKinds) });
        };
        void load();
        return () => {
            isStale = true;
        };
    }, [open, idea.id, attempt]);

    // "Set up" opens another tab: what is ready is read again when the person comes back.
    const awaitsSetup = open && state.phase === 'ready' && !state.options.plugins.every(isReady);
    useEffect(() => {
        if (!awaitsSetup) return;
        let isStale = false;
        const refresh = async () => {
            const result = await getIdeaBuildOptionsAction(idea.id).catch(() => null);
            if (isStale || !result?.ok) return;
            const { options, disabledKinds } = result;
            setState({ phase: 'ready', options, disabledKinds: new Set(disabledKinds) });
        };
        window.addEventListener('focus', refresh);
        return () => {
            isStale = true;
            window.removeEventListener('focus', refresh);
        };
    }, [awaitsSetup, idea.id]);

    const changeOpen = useCallback(
        (next: boolean) => {
            if (!next) setState(LOADING);
            onOpenChange(next);
        },
        [onOpenChange],
    );
    const close = useCallback(() => changeOpen(false), [changeOpen]);

    const tryAgain = () => {
        setState(LOADING);
        setAttempt((count) => count + 1);
    };

    const leaveFor = useCallback(
        (href: string) => {
            close();
            router.push(href);
        },
        [close, router],
    );

    return (
        <Dialog open={open} onOpenChange={changeOpen}>
            <DialogContent className="max-w-lg p-5">
                <DialogClose onClose={close} />
                <DialogHeader className="mb-4 pr-8">
                    <DialogTitle className="text-sm font-semibold text-text dark:text-text-dark">
                        {t('title')}
                    </DialogTitle>
                    <DialogDescription className="line-clamp-2 text-xs">
                        {idea.title}
                    </DialogDescription>
                </DialogHeader>

                {state.phase === 'loading' && (
                    <p
                        role="status"
                        className={cn(mutedText, 'flex items-center justify-center gap-2 py-10')}
                    >
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        {t('loading')}
                    </p>
                )}

                {state.phase === 'failed' && (
                    <>
                        <div role="alert" className="py-6 text-center text-xs text-danger">
                            <p>{t('loadFailed')}</p>
                            {state.reason && <p className="mt-1">{state.reason}</p>}
                        </div>
                        <DialogFooter className="mt-2 flex-wrap gap-2">
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => leaveFor(workFormHref(idea.id))}
                            >
                                {t('openForm')}
                            </Button>
                            <Button size="sm" onClick={tryAgain}>
                                {t('tryAgain')}
                            </Button>
                        </DialogFooter>
                    </>
                )}

                {state.phase === 'ready' && (
                    <BuildIdeaForm
                        idea={idea}
                        options={state.options}
                        disabledKinds={state.disabledKinds}
                        onCancel={close}
                        onLeave={leaveFor}
                        onQueued={onQueued}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}

function BuildIdeaForm({
    idea,
    options,
    disabledKinds,
    onCancel,
    onLeave,
    onQueued,
}: {
    idea: BuildIdeaDialogProps['idea'];
    options: IdeaBuildOptions;
    disabledKinds: ReadonlySet<string>;
    onCancel: () => void;
    onLeave: (href: string) => void;
    onQueued?: (idea: WorkProposal) => void;
}) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');
    const tPage = useTranslations('dashboard.ideasPage');
    const [selection, setSelection] = useState<BuildIdeaSelection>(() =>
        initialSelection(options, disabledKinds),
    );
    const [readOptions, setReadOptions] = useState(options);
    if (options !== readOptions) {
        const pluginIds = tickNewlyReady(selection.pluginIds, readOptions, options);
        setReadOptions(options);
        setSelection({ ...selection, pluginIds });
    }
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, startSubmit] = useTransition();

    const change = (next: Partial<BuildIdeaSelection>) => {
        setError(null);
        setSelection((current) => ({ ...current, ...next }));
    };

    const isImprovement = selection.into === 'existing-work';
    const needsRepository = !isImprovement && startsFromRepository(selection.kind);
    const isQueued = options.automaticBuilds && QUEUEABLE.has(idea.status) && !needsRepository;
    const isIncomplete = isImprovement && selection.workId === null;

    const improve = async (workId: string) => {
        const result = await improveWorkWithIdeaAction(idea.id, {
            targetWorkId: workId,
            pluginIds: [...selection.pluginIds],
        });
        if (!result.ok) {
            setError(result.error ?? t('failed'));
            return;
        }
        const name = options.works.find((work) => work.id === workId)?.name ?? '';
        toast.success(t('improving', { name }));
        onLeave(ROUTES.DASHBOARD_WORK(workId));
    };

    const buildNewWork = async () => {
        const result = await chooseIdeaBuildAction(idea.id, newWorkChoices(selection), {
            queue: isQueued,
        });
        if (!result.ok) {
            setError(result.error ?? t('failed'));
            return;
        }
        if (!isQueued) {
            onLeave(workFormHref(idea.id, selection.kind));
            return;
        }
        toast.success(tPage('toasts.ideaQueued'));
        if (onQueued) {
            onCancel();
            onQueued(result.idea);
            return;
        }
        onLeave(ROUTES.DASHBOARD_IDEA(idea.id));
    };

    const submit = () => {
        setError(null);
        if (needsRepository) {
            onLeave(workFormHref(idea.id, selection.kind));
            return;
        }
        startSubmit(async () => {
            try {
                if (isImprovement && selection.workId) {
                    await improve(selection.workId);
                } else {
                    await buildNewWork();
                }
            } catch {
                setError(t('failed'));
            }
        });
    };

    let submitLabel = t('continue');
    if (isImprovement) submitLabel = t('improve');
    else if (isQueued) submitLabel = t('build');

    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                submit();
            }}
        >
            <fieldset disabled={isSubmitting} className="min-w-0 space-y-5">
                <Group label={t('into.label')}>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {(['new-work', 'existing-work'] as const).map((into) => (
                            <label key={into} className={cn(choiceRow, 'items-center')}>
                                <input
                                    type="radio"
                                    name="into"
                                    value={into}
                                    checked={selection.into === into}
                                    onChange={() => change({ into })}
                                    className="h-3.5 w-3.5 shrink-0 accent-primary dark:scheme-dark"
                                    data-testid={`build-idea-into-${into}`}
                                />
                                <span className="text-xs font-medium text-text dark:text-text-dark">
                                    {t(`into.${into}`)}
                                </span>
                            </label>
                        ))}
                    </div>
                </Group>

                {isImprovement ? (
                    <WorkPicker
                        works={options.works}
                        hasMoreWorks={options.hasMoreWorks}
                        value={selection.workId}
                        onChange={(workId) => change({ workId })}
                    />
                ) : (
                    <KindPicker
                        disabledKinds={disabledKinds}
                        suggestedKind={options.suggestedKind}
                        value={selection.kind}
                        onChange={(kind) => change({ kind })}
                    />
                )}

                {needsRepository && <p className={mutedText}>{t('kind.repositoryNote')}</p>}

                {!needsRepository && options.plugins.length > 0 && (
                    <PluginPicker
                        plugins={options.plugins}
                        value={selection.pluginIds}
                        onChange={(pluginIds) => change({ pluginIds })}
                    />
                )}
            </fieldset>

            {error && (
                <p role="alert" className="mt-4 text-xs text-danger">
                    {error}
                </p>
            )}

            <DialogFooter className="mt-5 flex-wrap gap-2">
                <Button variant="ghost" size="sm" onClick={onCancel} disabled={isSubmitting}>
                    {t('cancel')}
                </Button>
                <Button
                    type="submit"
                    size="sm"
                    loading={isSubmitting}
                    disabled={isIncomplete}
                    data-testid="build-idea-submit"
                >
                    {submitLabel}
                </Button>
            </DialogFooter>
        </form>
    );
}

function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
    const labelId = useId();
    return (
        <div role="group" aria-labelledby={labelId}>
            <p id={labelId} className="text-xs font-medium text-text dark:text-text-dark">
                {label}
            </p>
            {hint && <p className={cn(mutedText, 'mt-0.5')}>{hint}</p>}
            <div className="mt-2">{children}</div>
        </div>
    );
}

function KindPicker({
    disabledKinds,
    suggestedKind,
    value,
    onChange,
}: {
    disabledKinds: ReadonlySet<string>;
    suggestedKind: string | null;
    value: InitialWorkKind;
    onChange: (kind: InitialWorkKind) => void;
}) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');
    const tCreation = useTranslations('dashboard.workCreation');
    const descriptionId = useId();

    return (
        <Group label={t('kind.label')}>
            <div className="flex flex-wrap gap-2">
                {visibleKinds(disabledKinds).map((kind) => {
                    const { icon: Icon } = WORK_KIND_PRESENTATION[kind];
                    const isSwitchedOff = disabledKinds.has(kind);
                    return (
                        <label
                            key={kind}
                            className={cn(
                                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs transition-colors',
                                'has-focus-visible:ring-2 has-focus-visible:ring-primary/30',
                                isSwitchedOff
                                    ? 'cursor-not-allowed border-border/40 bg-foreground/[0.03] text-text-muted dark:border-white/5 dark:text-text-muted-dark'
                                    : 'cursor-pointer border-border/60 text-text-secondary hover:border-border hover:text-text has-checked:border-text has-checked:bg-text has-checked:text-white dark:border-white/10 dark:text-text-secondary-dark dark:hover:border-white/20 dark:hover:text-text-dark dark:has-checked:border-white dark:has-checked:bg-white dark:has-checked:text-black',
                            )}
                        >
                            <input
                                type="radio"
                                name="kind"
                                value={kind}
                                checked={value === kind}
                                disabled={isSwitchedOff}
                                onChange={() => onChange(kind)}
                                className="sr-only"
                                aria-describedby={value === kind ? descriptionId : undefined}
                                data-testid={`build-idea-kind-${kind}`}
                            />
                            <Icon className="size-3.5" aria-hidden="true" />
                            {tCreation(`kinds.${kind}`)}
                            {isSwitchedOff && <Tag>{t('kind.soon')}</Tag>}
                            {!isSwitchedOff && kind === suggestedKind && (
                                <Tag>{t('kind.suggested')}</Tag>
                            )}
                        </label>
                    );
                })}
            </div>
            <p id={descriptionId} className={cn(mutedText, 'mt-2')}>
                {tCreation(`kindDescriptions.${value}`)}
            </p>
        </Group>
    );
}

/** Takes the colour of the text it sits in, so it reads on a selected chip too. */
function Tag({ children }: { children: ReactNode }) {
    return (
        <span className="rounded-full border border-current/30 px-1.5 text-[11px] leading-4 font-medium">
            {children}
        </span>
    );
}

function WorkPicker({
    works,
    hasMoreWorks,
    value,
    onChange,
}: {
    works: IdeaBuildTargetOption[];
    hasMoreWorks: boolean;
    value: string | null;
    onChange: (workId: string) => void;
}) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');
    const [search, setSearch] = useState('');

    if (works.length === 0) {
        return (
            <Group label={t('work.label')}>
                <p
                    className={cn(
                        mutedText,
                        'rounded-lg border border-dashed border-border px-3 py-6 text-center dark:border-border-dark',
                    )}
                >
                    {t('work.empty')}
                </p>
            </Group>
        );
    }

    const term = search.trim().toLowerCase();
    const matches = works.filter(
        (work) => work.name.toLowerCase().includes(term) || work.slug.includes(term),
    );

    return (
        <Group label={t('work.label')} hint={t('work.hint')}>
            {works.length >= SEARCH_FROM && (
                <div className="relative mb-2">
                    <Search
                        className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted dark:text-text-muted-dark"
                        aria-hidden="true"
                    />
                    <input
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        // Enter would submit the form while the person is still looking.
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') event.preventDefault();
                        }}
                        placeholder={t('work.search')}
                        aria-label={t('work.search')}
                        className="h-8 w-full rounded-lg border border-border bg-transparent ps-8 pe-2 text-sm text-text outline-none placeholder:text-text-muted focus-visible:border-primary dark:border-border-dark dark:text-text-dark dark:placeholder:text-text-muted-dark"
                    />
                </div>
            )}
            <div className="-m-0.5 max-h-52 space-y-1.5 overflow-y-auto p-0.5">
                {matches.map((work) => (
                    <label key={work.id} className={cn(choiceRow, 'items-center py-2')}>
                        <input
                            type="radio"
                            name="work"
                            value={work.id}
                            checked={value === work.id}
                            onChange={() => onChange(work.id)}
                            className="h-3.5 w-3.5 shrink-0 accent-primary dark:scheme-dark"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-text dark:text-text-dark">
                            {work.name}
                        </span>
                        <WorkKindBadge kind={work.kind} />
                    </label>
                ))}
                {matches.length === 0 && (
                    <p className={cn(mutedText, 'py-6 text-center')}>{t('work.noMatch')}</p>
                )}
            </div>
            {hasMoreWorks && <p className={cn(mutedText, 'mt-2')}>{t('work.more')}</p>}
        </Group>
    );
}

function PluginPicker({
    plugins,
    value,
    onChange,
}: {
    plugins: IdeaBuildPluginOption[];
    value: ReadonlySet<string>;
    onChange: (pluginIds: ReadonlySet<string>) => void;
}) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');

    const toggle = (pluginId: string) => {
        const next = new Set(value);
        if (!next.delete(pluginId)) next.add(pluginId);
        onChange(next);
    };

    return (
        <Group label={t('plugins.label')} hint={t('plugins.hint')}>
            <ul className="space-y-1.5">
                {plugins.map((plugin) => (
                    <li key={plugin.pluginId}>
                        <PluginRow
                            plugin={plugin}
                            checked={value.has(plugin.pluginId)}
                            onToggle={() => toggle(plugin.pluginId)}
                        />
                    </li>
                ))}
            </ul>
        </Group>
    );
}

function PluginRow({
    plugin,
    checked,
    onToggle,
}: {
    plugin: IdeaBuildPluginOption;
    checked: boolean;
    onToggle: () => void;
}) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');
    const inputId = useId();
    const isLocked = !isReady(plugin) || plugin.alwaysOn;

    return (
        <div className="flex items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 dark:border-border-dark">
            <input
                type="checkbox"
                id={inputId}
                checked={checked}
                disabled={isLocked}
                onChange={onToggle}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50 dark:scheme-dark"
                data-testid={`build-idea-plugin-${plugin.pluginId}`}
            />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <label
                        htmlFor={inputId}
                        className="text-xs font-medium text-text dark:text-text-dark"
                    >
                        {plugin.name}
                    </label>
                    <PluginStatus plugin={plugin} />
                </div>
                {plugin.reason && <p className={cn(mutedText, 'mt-0.5')}>{plugin.reason}</p>}
            </div>
        </div>
    );
}

function PluginStatus({ plugin }: { plugin: IdeaBuildPluginOption }) {
    const t = useTranslations('dashboard.ideasPage.buildDialog');

    if (plugin.setup !== null) {
        return (
            <span className="inline-flex flex-wrap items-center gap-x-1.5 text-xs text-warning">
                {t(`plugins.needs.${plugin.setup}`)}
                {/* A new tab: leaving this page would drop the choices made so far. */}
                <a
                    href={ROUTES.DASHBOARD_SETTINGS_PLUGIN_CATEGORY(plugin.category)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-text underline underline-offset-2 hover:no-underline dark:text-text-dark"
                >
                    {t('plugins.setUp')}
                </a>
            </span>
        );
    }
    if (plugin.alwaysOn) return <span className={mutedText}>{t('plugins.alwaysOn')}</span>;
    return null;
}
