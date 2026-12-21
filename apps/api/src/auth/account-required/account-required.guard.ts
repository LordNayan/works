import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { UserRepository } from '@ever-works/agent/database';
import { requestPathOf, type DemoGuardedRequest } from '../../demo/demo-restrictions.guard';
import type { AuthenticatedUser } from '../types/auth.types';
import { ACCOUNT_REQUIRED_ROUTES, type AccountRequiredAction } from './account-required-routes';

/** The `code` of the refusal; the web turns it into a message with a link to save the account. */
export const ACCOUNT_REQUIRED_CODE = 'ACCOUNT_REQUIRED';

const DEMO_PROVIDER = 'demo';

type GuardedRequest = DemoGuardedRequest & { readonly user?: Partial<AuthenticatedUser> | null };

/** `403 { code: 'ACCOUNT_REQUIRED', action }`: a temporary account asked for what needs a saved one. */
export class AccountRequiredException extends ForbiddenException {
    constructor(readonly action: AccountRequiredAction) {
        super({
            statusCode: 403,
            code: ACCOUNT_REQUIRED_CODE,
            action,
            message: 'Save this temporary account with an email and a password to do this.',
        });
    }
}

/**
 * Refuses the routes `ACCOUNT_REQUIRED_ROUTES` names to a temporary (anonymous) account, whichever
 * credential it calls with. A request no row names passes at once, with no lookup.
 *
 * Runs after `AuthSessionGuard`. A session says whether its account is temporary; an API key does
 * not, so then the user row decides. A session that still says "temporary" is checked against the
 * row as well: the account may have been saved since. Demo sandboxes are anonymous too, but cannot
 * be saved: `DemoRestrictionsGuard` answers for them.
 */
@Injectable()
export class AccountRequiredGuard implements CanActivate {
    constructor(private readonly users: UserRepository) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        if (context.getType() !== 'http') return true;

        const request = context.switchToHttp().getRequest<GuardedRequest>();
        const action = accountRequiredActionOf(request);
        if (!action) return true;

        const caller = request.user;
        if (!caller?.userId || caller.isAnonymous === false) return true;

        const user = await this.users.findById(caller.userId);
        const isTemporary = user?.isAnonymous === true;
        const isDemoSandbox = user?.registrationProvider === DEMO_PROVIDER;
        if (!isTemporary || isDemoSandbox) return true;

        throw new AccountRequiredException(action);
    }
}

/** What the request needs a saved account for, or null when it is open to a temporary one. */
export function accountRequiredActionOf(request: DemoGuardedRequest): AccountRequiredAction | null {
    const method = typeof request.method === 'string' ? request.method.toUpperCase() : '';
    const candidates = ACCOUNT_REQUIRED_ROUTES.filter((route) => route.method === method);
    if (candidates.length === 0) return null;

    const path = requestPathOf(request);
    const match = candidates.find(
        (route) => route.path.test(path) && (!route.when || route.when(request)),
    );
    return match?.action ?? null;
}
