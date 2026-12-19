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

function matchesOperation(operation: unknown, method: string | undefined) {
    return (
        (operation === 'catalog' && method === 'GET') ||
        (operation === 'propose' && method === 'POST')
    );
}

function allowsScopes(principal: IntegrationPrincipal, operation: unknown) {
    const required =
        operation === 'catalog' && principal.scopes.length === 1 ? SI_READ_SCOPES : SI_FEED_SCOPES;
    return (
        principal.scopes.length === required.length &&
        required.every((scope) => principal.scopes.includes(scope))
    );
}

function usesAlternateIdentity(
    principal: IntegrationPrincipal,
    headers: Record<string, string | string[] | undefined> | undefined,
) {
    return (
        principal.allowedOrganizationIds.length !== 1 ||
        !!principal.actAsUserId ||
        headers?.[INTEGRATION_HEADERS.actAsUser] !== undefined ||
        headers?.[INTEGRATION_HEADERS.syncOrigin] !== undefined
    );
}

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
    if (
        !dedicated ||
        !enabled ||
        !matchesOperation(operation, method) ||
        usesAlternateIdentity(principal, headers) ||
        !allowsScopes(principal, operation)
    ) {
        throw new IntegrationHttpException(
            403,
            'never_for_ever_si',
            'This operation is unavailable for this connection.',
        );
    }
}
