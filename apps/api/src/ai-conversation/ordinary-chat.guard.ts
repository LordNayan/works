import {
    ForbiddenException,
    Injectable,
    type CanActivate,
    type ExecutionContext,
} from '@nestjs/common';
import { hasDisplayOnlyContext } from '@ever-works/contracts';

export function requireOrdinaryChat(value: unknown): void {
    if (hasDisplayOnlyContext(value)) {
        throw new ForbiddenException('This reply can only be viewed in its original panel.');
    }
}

/** Inspect the original body before whitelisting can discard a protected tool result. */
@Injectable()
export class OrdinaryChatGuard implements CanActivate {
    canActivate(context: ExecutionContext) {
        requireOrdinaryChat(context.switchToHttp().getRequest<{ body?: unknown }>().body);
        return true;
    }
}
