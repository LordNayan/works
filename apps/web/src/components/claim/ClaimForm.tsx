'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { acceptClaim } from '@/app/actions/claim';
import type { ClaimPreview, ClaimAcceptResult, ClaimRepoTransfer } from '@/lib/api/claim';

interface ClaimFormProps {
    token: string;
    preview: ClaimPreview;
}

export function ClaimForm({ token, preview }: ClaimFormProps) {
    const t = useTranslations('claim');
    const [pending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<ClaimAcceptResult | null>(null);

    const isOwnerClaim = preview.role === 'owner-claim';

    // Security: `providerAcceptanceUrl` comes from the claim-accept API response
    // (ultimately a git-provider value) and is rendered into an `<a href
    // target="_blank">`. React does NOT sanitize the `href` attribute, so a
    // `javascript:`/`data:` scheme would execute on click and `rel="noreferrer"`
    // does not block it. Only follow validated http(s) URLs; anything else yields
    // `undefined` and the link is omitted. Mirrors `safeExternalUrl` in
    // FeedRow.tsx / ComparisonDetailClient.tsx.
    const acceptanceHref = result ? safeExternalUrl(result.providerAcceptanceUrl) : undefined;
    // An owner-claim transfers only the repositories this Work provably made; every other
    // one is `kept` where it is, and the claimant should learn which ones and why.
    const keptRepositories =
        result?.repoTransfers?.filter((record) => record.status === 'kept') ?? [];

    if (result) {
        return (
            <div className="rounded-md border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 p-4 space-y-3 text-sm">
                <p className="font-medium">Invitation accepted</p>
                {result.transferStatus === 'pending_recipient_acceptance' ? (
                    <>
                        <p>
                            The repository transfer is pending. Accept it on your git provider to
                            finish handover.
                        </p>
                        {acceptanceHref ? (
                            <a
                                href={acceptanceHref}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-block underline"
                            >
                                Open transfer page →
                            </a>
                        ) : null}
                    </>
                ) : result.transferStatus === 'completed' ? (
                    <p>Repository transfer completed.</p>
                ) : result.transferStatus === 'failed' ? (
                    <p>
                        The repository transfer attempt failed. The invitation is recorded — contact
                        the inviter to retry.
                    </p>
                ) : (
                    <p>
                        You now have access to{' '}
                        <a href={`/works/${result.workId}`} className="underline">
                            {preview.workName}
                        </a>
                        .
                    </p>
                )}
                {keptRepositories.length > 0 ? (
                    <div className="space-y-1">
                        <p>
                            {keptRepositories.length === 1
                                ? 'This repository was not transferred and stays where it is:'
                                : 'These repositories were not transferred and stay where they are:'}
                        </p>
                        <ul className="list-disc space-y-1 pl-5">
                            {keptRepositories.map((record) => (
                                <li key={`${record.owner ?? ''}/${record.repo}`}>
                                    <KeptRepositoryName record={record} />:{' '}
                                    {keptReasonSentence(record.reason)}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}
                {/* An accepted claim always opens the Work: an owner-claim makes the claimant its
                    owner at once, even while a repository transfer waits on the git provider. */}
                {result.workId ? (
                    <a href={`/works/${result.workId}`} className="inline-block underline">
                        Go to {preview.workName} →
                    </a>
                ) : null}
            </div>
        );
    }

    const describeAcceptError = (code: string): string => {
        if (code.includes('outside_organization')) {
            return t('errors.outsideOrganization');
        }
        return humanizeAcceptError(code);
    };

    const onAccept = () => {
        setError(null);
        startTransition(async () => {
            const outcome = await acceptClaim(token);
            if (outcome.ok) {
                setResult(outcome.result);
            } else {
                setError(describeAcceptError(outcome.error));
            }
        });
    };

    return (
        <div className="space-y-3">
            {error ? (
                <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 p-3 text-sm">
                    {error}
                </div>
            ) : null}
            <Button onClick={onAccept} disabled={pending} className="w-full">
                {pending
                    ? 'Accepting…'
                    : isOwnerClaim
                      ? 'Accept and start transfer'
                      : 'Accept invitation'}
            </Button>
            {isOwnerClaim ? (
                <p className="text-xs text-text-secondary">
                    Accepting will initiate the repository transfer. You may need to confirm on your
                    git provider afterward.
                </p>
            ) : null}
        </div>
    );
}

/**
 * A kept repository's full name, linked to it on GitHub when the owner is known (owner-claim
 * transfers run on GitHub only: the GitHub plugin is the one git provider that can transfer a
 * repository). Each segment is URL-encoded, so a stored name cannot change the link's path.
 */
function KeptRepositoryName({ record }: { record: ClaimRepoTransfer }) {
    if (!record.owner) {
        return <span className="font-medium">{record.repo}</span>;
    }
    const href = `https://github.com/${encodeURIComponent(record.owner)}/${encodeURIComponent(record.repo)}`;
    return (
        <a href={href} target="_blank" rel="noreferrer" className="font-medium underline">
            {record.owner}/{record.repo}
        </a>
    );
}

/**
 * The API words a kept repository's `reason` for the claimant, from a fixed set of clauses
 * (`CLAIM_KEPT_REPOSITORY_REASONS` in `@ever-works/agent`, e.g. "another Work uses it"); the
 * detailed reason, which can name another account's repository, stays in the server log.
 * Rendered as text, as a sentence.
 */
function keptReasonSentence(reason: string | undefined): string {
    const text = reason?.trim();
    if (!text) return 'No reason was given.';
    const sentence = text.charAt(0).toUpperCase() + text.slice(1);
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function humanizeAcceptError(code: string): string {
    if (code.includes('mismatch')) {
        return 'The signed-in account does not match the recipient on this invitation.';
    }
    if (code.includes('expired')) return 'This invitation has expired.';
    if (code.includes('revoked')) return 'This invitation has been revoked.';
    if (code.includes('already')) return 'This invitation has already been accepted.';
    if (code.includes('state_changed')) {
        return 'Someone else just accepted or revoked this invitation.';
    }
    if (code === 'claim_failed' || code === 'preview_failed') {
        return 'We could not complete the claim. Please try again.';
    }
    // Security: never surface the raw backend error string to the DOM — an
    // unrecognized `code` is the propagated `err.message` and may carry internal
    // details (SQL/ORM fragments, service identifiers). Fall through to a generic
    // message, mirroring the `default:` branch of `humanizeError` in
    // claim/[token]/page.tsx.
    return 'We could not complete the claim. Please try again.';
}

// Security: only follow validated http(s) URLs; reject `javascript:`/`data:`/
// other schemes (and non-string values, which throw in `new URL` and hit the
// catch) so a poisoned `providerAcceptanceUrl` cannot land a working XSS anchor.
function safeExternalUrl(raw: string | undefined | null): string | undefined {
    if (!raw) return undefined;
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return undefined;
        }
        return parsed.toString();
    } catch {
        return undefined;
    }
}
