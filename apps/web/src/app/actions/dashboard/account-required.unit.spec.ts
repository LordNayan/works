import { beforeEach, describe, expect, it, vi } from 'vitest';

const { changePlan, billing, invite } = vi.hoisted(() => ({
    changePlan: vi.fn(),
    billing: {
        startCreditCheckout: vi.fn(),
        startPlanCheckout: vi.fn(),
        updateAutoRecharge: vi.fn(),
        updatePayg: vi.fn(),
        setSeats: vi.fn(),
        resumeSubscription: vi.fn(),
        startPaymentMethodSetup: vi.fn(),
    },
    invite: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getAuthFromCookie: vi.fn(async () => ({ id: 'u-1' })) }));
vi.mock('@/lib/api/server-api', () => {
    class ApiResponseError extends Error {
        constructor(
            message: string,
            readonly statusCode: number,
            readonly code?: string,
        ) {
            super(message);
        }
    }
    return { ApiResponseError };
});
vi.mock('@/lib/api/credits', () => ({ subscriptionsAPI: { changePlan } }));
vi.mock('@/lib/api/billing', () => ({ billingAPI: billing }));
vi.mock('@/lib/api/org-members', () => ({ orgMembersAPI: { invite } }));

import { ApiResponseError } from '@/lib/api/server-api';
import * as billingActions from './billing';
import { inviteToOrganizationAction } from './org-members';

const REASON = 'Sign up to buy a plan or credits.';
const refusal = () => new ApiResponseError(REASON, 403, 'ACCOUNT_REQUIRED');
const otherRefusal = () => new ApiResponseError('internal detail', 403, 'FORBIDDEN');

const PAYMENTS = [
    ['changePlanAction', changePlan, () => billingActions.changePlanAction('pro')],
    [
        'startCreditCheckoutAction',
        billing.startCreditCheckout,
        () => billingActions.startCreditCheckoutAction('p'),
    ],
    [
        'startPlanCheckoutAction',
        billing.startPlanCheckout,
        () => billingActions.startPlanCheckoutAction('pro'),
    ],
    [
        'updateAutoRechargeAction',
        billing.updateAutoRecharge,
        () => billingActions.updateAutoRechargeAction({ enabled: true }),
    ],
    [
        'updatePaygAction',
        billing.updatePayg,
        () => billingActions.updatePaygAction({ enabled: true }),
    ],
    ['updateSeatsAction', billing.setSeats, () => billingActions.updateSeatsAction(2)],
    [
        'resumeSubscriptionAction',
        billing.resumeSubscription,
        () => billingActions.resumeSubscriptionAction(),
    ],
    [
        'startPaymentMethodSetupAction',
        billing.startPaymentMethodSetup,
        () => billingActions.startPaymentMethodSetupAction(),
    ],
] as const;

describe('actions refused to a temporary account', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    it.each(PAYMENTS)('%s says to sign up first', async (_name, api, run) => {
        api.mockRejectedValue(refusal());
        await expect(run()).resolves.toMatchObject({ success: false, error: REASON });
    });

    it.each(PAYMENTS)('%s still hides any other refusal', async (_name, api, run) => {
        api.mockRejectedValue(otherRefusal());
        const result = await run();
        expect(result.success).toBe(false);
        expect(result.error).not.toContain('internal detail');
    });

    it('an organization invitation answers its own code', async () => {
        invite.mockRejectedValue(refusal());
        await expect(inviteToOrganizationAction('o-1', 'a@example.test')).resolves.toEqual({
            status: 'error',
            code: 'account_required',
        });
    });

    it('an organization invitation refused for another reason stays unknown', async () => {
        invite.mockRejectedValue(otherRefusal());
        await expect(inviteToOrganizationAction('o-1', 'a@example.test')).resolves.toEqual({
            status: 'error',
            code: 'unknown',
        });
    });
});
