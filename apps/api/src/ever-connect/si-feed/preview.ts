import { createHmac, timingSafeEqual } from 'node:crypto';
import { IntegrationHttpException } from '../../auth/integration/integration-http.exception';
import { refused } from './access';

export const PREVIEW_HEADER = 'x-ever-si-preview';
const LIFETIME_MS = 60_000;

function key(): Buffer {
    const value = process.env.EVER_WORKS_SI_PREVIEW_KEY;
    if (value && /^[A-Za-z0-9_-]{43}$/.test(value)) {
        const bytes = Buffer.from(value, 'base64url');
        if (bytes.toString('base64url') === value) return bytes;
    }
    throw new IntegrationHttpException(
        503,
        'consent_unavailable',
        'Preview verification unavailable.',
    );
}

// Bind the exact reviewed content to this release, member and key. Changing the
// preview semantics must change this domain. No database write during a dry run.
function proof(keyId: string, binding: string, requestHash: string, issued: number): Buffer {
    const message = JSON.stringify([
        'ever-works/si-preview/v1',
        keyId,
        binding,
        requestHash,
        issued,
        'external',
        'pending',
        [],
    ]);
    return createHmac('sha256', key()).update(message).digest();
}

export function previewProof(keyId: string, binding: string, requestHash: string): string {
    const issued = Date.now();
    return issued + '.' + proof(keyId, binding, requestHash, issued).toString('base64url');
}

export function requirePreview(
    header: unknown,
    keyId: string,
    binding: string,
    requestHash: string,
): void {
    if (typeof header !== 'string' || !/^[1-9][0-9]{12}\.[A-Za-z0-9_-]{43}$/.test(header))
        throw refused();
    const [stamp, encoded] = header.split('.');
    const issued = Number(stamp);
    const age = Date.now() - issued;
    if (age < 0 || age >= LIFETIME_MS) throw refused();
    const supplied = Buffer.from(encoded, 'base64url');
    if (
        supplied.toString('base64url') !== encoded ||
        !timingSafeEqual(supplied, proof(keyId, binding, requestHash, issued))
    )
        throw refused();
}
