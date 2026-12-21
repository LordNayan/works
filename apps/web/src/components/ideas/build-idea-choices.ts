import { toIdeaBuildableWorkKind } from '@ever-works/contracts';
import type {
    IdeaBuildChoices,
    IdeaBuildOptions,
    IdeaBuildPluginOption,
} from '@/lib/api/work-proposals';
import { ROUTES } from '@/lib/constants';
import { WORK_KIND_ORDER, type InitialWorkKind } from '@/lib/work-kinds/chip-values';
import { isHiddenWhenDisabled } from '@/lib/work-kinds/flag-gated-kinds';

/** The type `/works/new` starts on when nothing else is known. */
const DEFAULT_KIND: InitialWorkKind = 'website';

/** What the person has picked in the Build dialog so far. */
export interface BuildIdeaSelection {
    into: 'new-work' | 'existing-work';
    kind: InitialWorkKind;
    pluginIds: ReadonlySet<string>;
    workId: string | null;
}

/** The types the Work form offers, under the same flags: hidden there is hidden here. */
export function visibleKinds(disabledKinds: ReadonlySet<string>): InitialWorkKind[] {
    return WORK_KIND_ORDER.filter(
        (kind) => !(isHiddenWhenDisabled(kind) && disabledKinds.has(kind)),
    );
}

export function isReady(plugin: IdeaBuildPluginOption): boolean {
    return plugin.setup === null;
}

/**
 * Where the dialog opens: what the last build was asked for, else what the AI
 * suggests. Every recommended plugin that is ready starts ticked.
 */
export function initialSelection(
    options: IdeaBuildOptions,
    disabledKinds: ReadonlySet<string>,
): BuildIdeaSelection {
    const isOn = (kind: InitialWorkKind | null): kind is InitialWorkKind =>
        kind !== null && !disabledKinds.has(kind);
    const kind =
        [options.buildKind, options.suggestedKind, DEFAULT_KIND, ...WORK_KIND_ORDER].find(isOn) ??
        DEFAULT_KIND;

    const lastPluginIds = options.buildPluginIds;
    const ticked = options.plugins.filter((plugin) => {
        const wasUnticked = lastPluginIds !== null && !lastPluginIds.includes(plugin.pluginId);
        return isReady(plugin) && (plugin.alwaysOn || !wasUnticked);
    });

    const hasTarget = options.works.some((work) => work.id === options.targetWorkId);
    return {
        into: hasTarget ? 'existing-work' : 'new-work',
        kind,
        pluginIds: new Set(ticked.map((plugin) => plugin.pluginId)),
        workId: hasTarget ? options.targetWorkId : null,
    };
}

/** Ticks the plugins that were set up since the options were last read; nothing else moves. */
export function tickNewlyReady(
    pluginIds: ReadonlySet<string>,
    before: IdeaBuildOptions,
    now: IdeaBuildOptions,
): ReadonlySet<string> {
    const neededSetup = new Set(
        before.plugins.filter((plugin) => !isReady(plugin)).map((plugin) => plugin.pluginId),
    );
    const newlyReady = now.plugins.filter(
        (plugin) => isReady(plugin) && neededSetup.has(plugin.pluginId),
    );
    return new Set([...pluginIds, ...newlyReady.map((plugin) => plugin.pluginId)]);
}

/** `repo` and `app` start from a repository address: no Idea text, no generated content. */
export function startsFromRepository(kind: InitialWorkKind): boolean {
    return toIdeaBuildableWorkKind(kind) === null;
}

export function newWorkChoices(selection: BuildIdeaSelection): IdeaBuildChoices {
    return {
        kind: toIdeaBuildableWorkKind(selection.kind),
        pluginIds: [...selection.pluginIds],
        targetWorkId: null,
    };
}

/** The Work form, on the chosen type. */
export function workFormHref(ideaId: string, kind?: InitialWorkKind): string {
    const form = ROUTES.DASHBOARD_WORKS_NEW;
    if (kind && startsFromRepository(kind)) return `${form}?kind=${kind}&mode=manual`;
    const withIdea = `${form}?proposal=${ideaId}`;
    return kind ? `${withIdea}&kind=${kind}` : withIdea;
}
