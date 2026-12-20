import type { Work } from '@ever-works/agent/entities';

/**
 * Opt-in switch for EVERY Work: `SITE_REDEPLOY_AFTER_TEMPLATE_SYNC=true`
 * redeploys a managed (server-side, digest-pinned) site once its image is
 * rebuilt after the hourly website template sync changed its website
 * repository. Unless it is `true`, each Work decides for itself
 * ({@link redeploysAfterTemplateSync}): every such redeploy makes dozens of
 * GitHub REST calls on the Work owner's token.
 *
 * Kept here, with the event, so the scheduler (which emits it) and the deploy
 * side (which acts on it) read one switch without importing each other.
 */
export const TEMPLATE_SYNC_REDEPLOY_ENV = 'SITE_REDEPLOY_AFTER_TEMPLATE_SYNC';

export const isTemplateSyncRedeployEnabled = (): boolean =>
    (process.env[TEMPLATE_SYNC_REDEPLOY_ENV] || '').trim().toLowerCase() === 'true';

/**
 * Whether this Work's site is redeployed after a template sync: the switch is
 * on for every Work, or the Work turned its own setting on.
 */
export const redeploysAfterTemplateSync = (
    work: Pick<Work, 'websiteTemplateAutoRedeploy'>,
): boolean => isTemplateSyncRedeployEnabled() || work.websiteTemplateAutoRedeploy === true;

/**
 * The hourly website template sync ({@link WebsiteTemplateSchedulerService})
 * replaced a Work's website repository with a newer template, and read the
 * head of the branch its production site is built from before and after.
 *
 * Emitted only for a Work whose site is redeployed after a template sync
 * ({@link redeploysAfterTemplateSync}), for consumers that must act once the
 * website changed: a managed (digest-pinned) site runs the image of its last
 * deploy until it is redeployed (`SiteRebuildService`).
 */
export class WebsiteTemplateSyncedEvent {
    static readonly EVENT_NAME = 'work.website-template.synced';

    constructor(
        readonly workId: string,
        /** The website branch the production site is built from (`template.branch`). */
        readonly branch: string,
        /** Its head before the sync; `null` when it could not be read. */
        readonly headBefore: string | null,
        /** Its head after the sync (and after a content kind's renderer). */
        readonly headAfter: string,
    ) {}
}
