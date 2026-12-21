import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { toastError, push } = vi.hoisted(() => ({ toastError: vi.fn(), push: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: toastError } }));
vi.mock('next-intl', async () => {
    const { enUseTranslations } = await import('@/lib/auth/__tests__/en-messages');
    return { useTranslations: enUseTranslations };
});
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push }) }));

import { browserApiFetch } from '@/lib/api/browser-api';
import { AccountRequiredToaster } from './AccountRequiredToaster';

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fetchAnswering(response: Response): Promise<Response> {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => response),
    );
    const answer = await browserApiFetch('/api/fleet/schedules', { method: 'POST' });
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return answer;
}

describe('a refused browser fetch on a temporary account', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('says what to do, offers the way there, and leaves the response to the caller', async () => {
        render(<AccountRequiredToaster />);
        const body = { statusCode: 403, code: 'ACCOUNT_REQUIRED', action: 'schedule' };

        const response = await fetchAnswering(json(403, body));

        expect(toastError).toHaveBeenCalledTimes(1);
        const [message, options] = toastError.mock.calls[0];
        expect(message).toBe('Sign up to run this on a schedule.');
        expect(options.id).toBe('account-required-schedule');
        expect(options.action.label).toBe('Save my account');
        options.action.onClick();
        expect(push).toHaveBeenCalledWith('/save-account');
        expect(await response.json()).toMatchObject(body);
    });

    it.each([
        ['another refusal', json(403, { code: 'FORBIDDEN' })],
        ['an unknown action', json(403, { code: 'ACCOUNT_REQUIRED', action: 'teleport' })],
        ['a server error', json(500, { code: 'ACCOUNT_REQUIRED', action: 'publish' })],
        ['a success', json(200, { code: 'ACCOUNT_REQUIRED', action: 'publish' })],
    ])('says nothing for %s', async (_label, response) => {
        render(<AccountRequiredToaster />);
        await fetchAnswering(response);
        expect(toastError).not.toHaveBeenCalled();
    });
});
