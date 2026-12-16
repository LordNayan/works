import { SetMetadata } from '@nestjs/common';
import { INTEGRATION_HEADERS, type IntegrationScope } from '@ever-works/contracts';
import type { IntegrationPrincipal } from '../types/auth.types';
import { IntegrationHttpException } from './integration-http.exception';

// Admission uses handler metadata, never a path prefix or caller-supplied route.
const SI_OPERATION = 'ew:integration:si-operation';
export type FeedOperation = 'catalog' | 'propose';
export const SiFeedOperation = (operation: FeedOperation) => SetMetadata(SI_OPERATION, operation);
export const SI_FEED_SCOPES = [
    'works:read',
    'ideas:write',
] as const satisfies readonly IntegrationScope[];

export const SI_READ_SCOPES = ['works:read'] as const satisfies readonly IntegrationScope[];

export function checkSiOperation(
    principal: IntegrationPrincipal,
    handler: object,
    method: string | undefined,
    headers: Record<string, string | string[] | undefined> | undefined,
    enabled: boolean,
) {
    const operation: unknown = handler && Reflect.getOwnMetadata(SI_OPERATION, handler);
    const dedicated = principal.integrationKind === 'ever-si';
    if (!dedicated && operation === undefined) return;
    const required =
        operation === 'catalog' && principal.scopes.length === 1 ? SI_READ_SCOPES : SI_FEED_SCOPES;
    if (
        !dedicated ||
        !enabled ||
        !(
            (operation === 'catalog' && method === 'GET') ||
            (operation === 'propose' && method === 'POST')
        ) ||
        principal.allowedOrganizationIds.length !== 1 ||
        principal.actAsUserId ||
        principal.scopes.length !== required.length ||
        !required.every((scope) => principal.scopes.includes(scope)) ||
        headers?.[INTEGRATION_HEADERS.actAsUser] !== undefined ||
        headers?.[INTEGRATION_HEADERS.syncOrigin] !== undefined
    ) {
        throw new IntegrationHttpException(
            403,
            'never_for_ever_si',
            'This operation is unavailable for this connection.',
        );
    }
}
