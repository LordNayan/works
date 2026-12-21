import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ClaimAcceptResult, ClaimPreview } from '@/lib/api/claim';
import messages from '../../../messages/en.json';
import { ClaimForm } from './ClaimForm';

/**
 * ClaimForm after a successful claim. An owner-claim transfers only the repositories the Work
 * provably made (see #3574); the others come back `kept` with a coarse reason, and the form
 * lists them. The status messages it showed before are pinned too.
 */

const acceptClaim = vi.fn();

vi.mock('@/app/actions/claim', () => ({
    acceptClaim: (...args: unknown[]) => acceptClaim(...args),
}));
// `Button` imports the locale-aware `Link`, which needs the Next runtime.
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));

const PREVIEW: ClaimPreview = {
    workName: 'Awesome Go',
    role: 'owner-claim',
    expiresAt: '2026-12-31T00:00:00.000Z',
    expectedProviderUsername: 'bob',
};

function accepted(over: Partial<ClaimAcceptResult> = {}): ClaimAcceptResult {
    return {
        invitationId: 'inv-1',
        workId: 'work-1',
        role: 'owner-claim',
        transferStatus: 'completed',
        ...over,
    };
}

function renderForm(preview: ClaimPreview = PREVIEW) {
    return render(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
            <ClaimForm token="tok-1" preview={preview} />
        </NextIntlClientProvider>,
    );
}

async function claimWith(result: ClaimAcceptResult, preview: ClaimPreview = PREVIEW) {
    acceptClaim.mockResolvedValue({ ok: true, result });
    renderForm(preview);
    await userEvent.click(screen.getByRole('button', { name: 'Accept and start transfer' }));
    await screen.findByText('Invitation accepted');
    expect(acceptClaim).toHaveBeenCalledTimes(1);
    expect(acceptClaim).toHaveBeenCalledWith('tok-1');
}

const KEPT_HEADING = /not transferred and stay(s)? where (it is|they are)/;

describe('ClaimForm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('kept repositories', () => {
        it('lists each kept repository with its reason, linked to GitHub when the owner is known', async () => {
            await claimWith(
                accepted({
                    transferStatus: 'pending_recipient_acceptance',
                    providerAcceptanceUrl: 'https://github.com/alice/alice-awesome-go/invitations',
                    repoTransfers: [
                        {
                            owner: 'alice',
                            repo: 'alice-awesome-go',
                            status: 'pending_recipient_acceptance',
                            providerAcceptanceUrl:
                                'https://github.com/alice/alice-awesome-go/invitations',
                        },
                        {
                            owner: 'ever-works-cloud',
                            repo: 'awesome-go-website',
                            status: 'kept',
                            reason: 'another Work uses it',
                        },
                        {
                            repo: 'awesome-go-data',
                            status: 'kept',
                            reason: 'it could not be checked right now',
                        },
                    ],
                }),
            );

            expect(
                screen.getByText(
                    'These repositories were not transferred and stay where they are:',
                ),
            ).toBeInTheDocument();
            const items = screen.getAllByRole('listitem');
            expect(items.map((item) => item.textContent)).toEqual([
                'ever-works-cloud/awesome-go-website: Another Work uses it.',
                'awesome-go-data: It could not be checked right now.',
            ]);

            const link = screen.getByRole('link', { name: 'ever-works-cloud/awesome-go-website' });
            expect(link).toHaveAttribute(
                'href',
                'https://github.com/ever-works-cloud/awesome-go-website',
            );
            expect(link).toHaveAttribute('target', '_blank');
            expect(link).toHaveAttribute('rel', 'noreferrer');
            // No owner, so no full name to link to.
            expect(screen.queryByRole('link', { name: /awesome-go-data/ })).toBeNull();
            // The transferred repository is not listed as kept.
            expect(screen.queryByText(/alice-awesome-go/)).toBeNull();
            // The pending transfer is still explained as before.
            expect(screen.getByRole('link', { name: 'Open transfer page →' })).toHaveAttribute(
                'href',
                'https://github.com/alice/alice-awesome-go/invitations',
            );
        });

        it('says it in the singular when every repository was kept (the claim reports failed)', async () => {
            await claimWith(
                accepted({
                    transferStatus: 'failed',
                    repoTransfers: [
                        {
                            owner: 'ever-works-cloud',
                            repo: 'awesome-go-website',
                            status: 'kept',
                            reason: 'nothing records this Work creating it, so it may not be this Work’s repository',
                        },
                    ],
                }),
            );

            expect(
                screen.getByText('This repository was not transferred and stays where it is:'),
            ).toBeInTheDocument();
            expect(screen.getByRole('listitem')).toHaveTextContent(
                'ever-works-cloud/awesome-go-website: Nothing records this Work creating it, so it may not be this Work’s repository.',
            );
            expect(screen.getByText(/The repository transfer attempt failed/)).toBeInTheDocument();
        });

        it('falls back to a generic sentence when no reason came back', async () => {
            await claimWith(
                accepted({
                    transferStatus: 'failed',
                    repoTransfers: [{ owner: 'ever-works-cloud', repo: 'x', status: 'kept' }],
                }),
            );

            expect(screen.getByRole('listitem')).toHaveTextContent(
                'ever-works-cloud/x: No reason was given.',
            );
        });

        it('URL-encodes the owner and name, so a stored name cannot change the link path', async () => {
            await claimWith(
                accepted({
                    transferStatus: 'failed',
                    repoTransfers: [
                        { owner: 'a/../b', repo: 'c?d#e', status: 'kept', reason: 'it changed.' },
                    ],
                }),
            );

            expect(screen.getByRole('link', { name: 'a/../b/c?d#e' })).toHaveAttribute(
                'href',
                'https://github.com/a%2F..%2Fb/c%3Fd%23e',
            );
            // A reason that already ends a sentence gets no second full stop.
            expect(screen.getByRole('listitem')).toHaveTextContent('a/../b/c?d#e: It changed.');
        });
    });

    describe('nothing kept: the success view is unchanged', () => {
        it('shows no kept list for an empty repoTransfers', async () => {
            await claimWith(accepted({ transferStatus: 'completed', repoTransfers: [] }));

            expect(screen.getByText('Repository transfer completed.')).toBeInTheDocument();
            expect(screen.queryByText(KEPT_HEADING)).toBeNull();
            expect(screen.queryByRole('list')).toBeNull();
        });

        it('shows no kept list when every repository was transferred', async () => {
            await claimWith(
                accepted({
                    transferStatus: 'completed',
                    repoTransfers: [
                        { owner: 'bob', repo: 'awesome-go-website', status: 'completed' },
                    ],
                }),
            );

            expect(screen.getByText('Repository transfer completed.')).toBeInTheDocument();
            expect(screen.queryByText(KEPT_HEADING)).toBeNull();
            expect(screen.queryByRole('list')).toBeNull();
            expect(screen.getByRole('link', { name: 'Go to Awesome Go →' })).toHaveAttribute(
                'href',
                '/works/work-1',
            );
        });

        it('keeps the pending-transfer message and link, and opens the Work the claimant now owns', async () => {
            await claimWith(
                accepted({
                    transferStatus: 'pending_recipient_acceptance',
                    providerAcceptanceUrl: 'https://github.com/bob/awesome-go-website/invitations',
                }),
            );

            expect(screen.getByText(/The repository transfer is pending/)).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Open transfer page →' })).toHaveAttribute(
                'href',
                'https://github.com/bob/awesome-go-website/invitations',
            );
            expect(screen.queryByText(KEPT_HEADING)).toBeNull();
            // The claim made the claimant the Work's owner, so the Work opens even while the
            // repository transfer still waits on the git provider.
            expect(screen.getByRole('link', { name: 'Go to Awesome Go →' })).toHaveAttribute(
                'href',
                '/works/work-1',
            );
        });

        it('keeps the failed-transfer message', async () => {
            await claimWith(accepted({ transferStatus: 'failed' }));

            expect(
                screen.getByText(
                    'The repository transfer attempt failed. The invitation is recorded — contact the inviter to retry.',
                ),
            ).toBeInTheDocument();
            expect(screen.queryByText(KEPT_HEADING)).toBeNull();
        });

        it('keeps the access message for a non-owner invitation', async () => {
            acceptClaim.mockResolvedValue({
                ok: true,
                result: accepted({ role: 'editor', transferStatus: 'not_required' }),
            });
            renderForm({ ...PREVIEW, role: 'editor' });
            await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

            expect(await screen.findByText(/You now have access to/)).toBeInTheDocument();
            expect(acceptClaim).toHaveBeenCalledWith('tok-1');
            expect(screen.queryByText(KEPT_HEADING)).toBeNull();
        });
    });

    describe('a refused claim', () => {
        async function refusedWith(code: string) {
            acceptClaim.mockResolvedValue({ ok: false, error: code });
            renderForm();
            await userEvent.click(
                screen.getByRole('button', { name: 'Accept and start transfer' }),
            );
        }

        it('says what to do instead when the Work belongs to an organization outside the account', async () => {
            await refusedWith('owner_claim_outside_organization');

            expect(
                await screen.findByText(
                    'This Work belongs to an organization you are not part of, so it cannot move to your account. Ask the person who invited you to add you to the Work as a manager instead.',
                ),
            ).toBeInTheDocument();
            expect(screen.queryByText('Invitation accepted')).toBeNull();
        });

        it('keeps the message for an invitation that changed since it was opened', async () => {
            await refusedWith('invitation_state_changed');

            expect(
                await screen.findByText('Someone else just accepted or revoked this invitation.'),
            ).toBeInTheDocument();
            expect(screen.queryByText('Invitation accepted')).toBeNull();
        });
    });
});
