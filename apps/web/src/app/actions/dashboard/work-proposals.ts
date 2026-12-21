'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
    workProposalsAPI,
    type CreateIdeaInput,
    type IdeaBuildChoices,
    type IdeaBuildOptions,
    type WorkProposal,
    type WorkProposalStatus,
} from '@/lib/api/work-proposals';
import { ApiResponseError } from '@/lib/api/server-api';
import { getDisabledWorkKinds } from '@/lib/feature-flags/work-kinds';
import { ALL_WORK_KIND_CHIP_VALUES } from '@/lib/work-kinds/chip-values';
// Security: server actions must independently verify authentication at the
// Next.js layer before proxying to backend mutation/read endpoints. Server
// actions are reachable as POST endpoints via the `Next-Action` header, so we
// cannot rely on UI gating alone. Mirrors works.ts / taxonomy.ts / work-schedule.ts.
import { getAuthFromCookie } from '@/lib/auth';
import { ROUTES } from '@/lib/constants';

// The dashboard preview block (home) and the dedicated /ideas page
// (Phase 5 PR N) both want their cache invalidated when an Idea is
// created / dismissed / built / accepted. Defining the paths in
// one place keeps each action's revalidate list a single source
// of truth.
const IDEA_REVALIDATE_PATHS = ['/[locale]/(dashboard)/(home)', '/[locale]/(dashboard)/ideas'];
function revalidateIdeaSurfaces() {
    for (const p of IDEA_REVALIDATE_PATHS) {
        revalidatePath(p, 'page');
    }
}

export async function refreshProposalsAction() {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await workProposalsAPI.refresh();
    revalidateIdeaSurfaces();
    return result;
}

export async function dismissProposalAction(proposalId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    await workProposalsAPI.dismiss(proposalId);
    revalidateIdeaSurfaces();
    return { ok: true };
}

export async function acceptProposalAction(proposalId: string, workId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await workProposalsAPI.accept(proposalId, workId);
    revalidateIdeaSurfaces();
    return result;
}

// Idea detail page (`/ideas/[id]`) — single-Idea fetch used by the
// live-status poller. `workProposalsAPI.get` returns `null` ONLY for a
// definitively gone/unauthorized id (404/403) and rethrows every other
// (transient) failure. That split is deliberate: the poller stops on
// `null` (the Idea is gone) but keeps retrying on a thrown error (a blip
// shouldn't look like deletion). Read-only, so no revalidation.
export async function getProposalAction(proposalId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    return workProposalsAPI.get(proposalId);
}

export async function getProposalsStatusAction() {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    return workProposalsAPI.status();
}

// `limit` is a pass-through to the API's existing paging param. The
// Task detail Idea picker reads a single capped page rather than the
// whole catalog; every other caller omits it and keeps the API default.
export async function listProposalsAction(
    statuses: WorkProposalStatus[] = ['pending'],
    opts: { missionId?: string; limit?: number } = {},
) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    return workProposalsAPI.list(statuses, opts);
}

// Phase 5 PR N — quick-add Idea from the `+ Add` button on the
// /ideas page. Returns the freshly-created Idea so the client can
// prepend it to its local list without round-tripping the whole
// catalog.
export async function createIdeaAction(input: CreateIdeaInput) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const idea = await workProposalsAPI.createUserManual(input);
    revalidateIdeaSurfaces();
    return idea;
}

/** The refusal for a Work type this person's flags switch off; `null` when it is on. */
async function switchedOffKindError(
    kind: IdeaBuildChoices['kind'],
    userId: string,
): Promise<string | null> {
    if (!kind) return null;
    const disabledKinds = await getDisabledWorkKinds([kind], userId);
    if (!disabledKinds.has(kind)) return null;
    const t = await getTranslations('actions.works');
    return t('kindUnavailable');
}

// Phase 5 PR N — queue an Idea for build from the IdeaCard's
// Build CTA. Returns the goal id so the future Mission detail
// page can pivot to it for live-run details.
export async function buildIdeaAction(proposalId: string, choices: IdeaBuildChoices = {}) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }
    const refusal = await switchedOffKindError(choices.kind, user.id);
    if (refusal) throw new Error(refusal);

    const result = await workProposalsAPI.build(proposalId, choices);
    revalidateIdeaSurfaces();
    return result;
}

/**
 * What the Build dialog's actions answer. A refusal comes back as a value: Next.js
 * hides the message of an error thrown by a server action in production, and the
 * person has to read why ("already generating", "you may not edit this Work").
 */
export type IdeaBuildResult<T> = ({ ok: true } & T) | { ok: false; error: string | null };

async function answerRefusal<T extends object>(
    work: () => Promise<T>,
): Promise<IdeaBuildResult<T>> {
    try {
        return { ok: true, ...(await work()) };
    } catch (error) {
        const isRefusal = error instanceof ApiResponseError && error.statusCode < 500;
        return { ok: false, error: isRefusal ? error.message : null };
    }
}

/** What the Build dialog offers, with the Work types this person's flags switch off. */
export async function getIdeaBuildOptionsAction(
    proposalId: string,
): Promise<IdeaBuildResult<{ options: IdeaBuildOptions; disabledKinds: string[] }>> {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    return answerRefusal(async () => {
        const [options, disabledKinds] = await Promise.all([
            workProposalsAPI.buildOptions(proposalId),
            getDisabledWorkKinds(ALL_WORK_KIND_CHIP_VALUES, user.id),
        ]);
        return { options, disabledKinds: [...disabledKinds] };
    });
}

/**
 * Build dialog, "New Work". `queue` starts the build; without it the choices are only
 * recorded and the person creates the Work in the form. The type's flag is checked
 * again here: hiding it in the dialog does not stop a hand-made request.
 */
export async function chooseIdeaBuildAction(
    proposalId: string,
    choices: IdeaBuildChoices,
    { queue }: { queue: boolean },
): Promise<IdeaBuildResult<{ idea: WorkProposal }>> {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const refusal = await switchedOffKindError(choices.kind, user.id);
    if (refusal) return { ok: false, error: refusal };

    const result = await answerRefusal(async () => {
        if (!queue) return { idea: await workProposalsAPI.recordBuildChoices(proposalId, choices) };
        const { idea } = await workProposalsAPI.build(proposalId, choices);
        return { idea };
    });
    if (result.ok) {
        revalidateIdeaSurfaces();
        revalidatePath(`/[locale]/(dashboard)/ideas/${proposalId}`, 'page');
    }
    return result;
}

/** Build dialog, "Improve an existing Work". */
export async function improveWorkWithIdeaAction(
    proposalId: string,
    input: { targetWorkId: string; pluginIds: string[] },
): Promise<IdeaBuildResult<{ workId: string }>> {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await answerRefusal(() => workProposalsAPI.improveWork(proposalId, input));
    if (result.ok) {
        revalidateIdeaSurfaces();
        revalidatePath(`/[locale]/(dashboard)/ideas/${proposalId}`, 'page');
        revalidatePath(`/[locale]/(dashboard)/works/${result.workId}`, 'page');
    }
    return result;
}

// Manual Retry for a FAILED Idea. Same shape as buildIdeaAction —
// the detail page swaps its CTA to the live "building" state on the
// returned Idea without waiting for the next poll tick.
export async function retryIdeaAction(proposalId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await workProposalsAPI.retry(proposalId);
    revalidateIdeaSurfaces();
    revalidatePath(`/[locale]/(dashboard)/ideas/${proposalId}`, 'page');
    return result;
}

// Re-build an already-built Idea into a NEW Work. The original Work
// is preserved — both stay in the Idea's linked-Works history.
export async function rebuildIdeaAction(proposalId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await workProposalsAPI.rebuild(proposalId);
    revalidateIdeaSurfaces();
    revalidatePath(`/[locale]/(dashboard)/ideas/${proposalId}`, 'page');
    return result;
}

// Hard-delete an Idea. Returns the API's structured refusal
// (`{ deleted: false, reason, count }`) instead of throwing when the
// delete is blocked, so the confirm dialog can name the blocker.
export async function deleteIdeaAction(proposalId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await workProposalsAPI.remove(proposalId);
    if (result.deleted) {
        revalidateIdeaSurfaces();
    }
    return result;
}

// Attachment actions — used by the PromptComposer-driven flow on
// /new (Idea chip) and the standalone /ideas quick-add. Lets the
// caller wire uploads to a freshly-created Idea once we have its id.

export async function attachUploadToIdeaAction(ideaId: string, uploadId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const row = await workProposalsAPI.addAttachment(ideaId, uploadId);
    revalidatePath(`/[locale]/(dashboard)/ideas/${ideaId}`, 'page');
    return row;
}

export async function detachIdeaAttachmentAction(ideaId: string, attachmentId: string) {
    const user = await getAuthFromCookie();
    if (!user) {
        redirect(ROUTES.AUTH_LOGIN);
    }

    const result = await workProposalsAPI.removeAttachment(ideaId, attachmentId);
    revalidatePath(`/[locale]/(dashboard)/ideas/${ideaId}`, 'page');
    return result;
}
