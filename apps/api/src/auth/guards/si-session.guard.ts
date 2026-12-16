import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';

/**
 * The web server unwraps its own cookie and explicitly forwards the member bearer.
 * Do not allow the session provider to fall back to ambient browser credentials here.
 * AuthSessionGuard has already validated the credential and identified its principal.
 */
@Injectable()
export class SiSessionGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        const { headers, user } = context
            .switchToHttp()
            .getRequest<Pick<Request, 'headers'> & { user?: { authMethod?: string } }>();
        return (
            user?.authMethod === 'session' &&
            headers.cookie === undefined &&
            typeof headers.authorization === 'string' &&
            /^Bearer [^\s,]+$/i.test(headers.authorization)
        );
    }
}
