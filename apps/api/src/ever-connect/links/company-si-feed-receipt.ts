import { createPublicKey, verify } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';

export interface CatalogDelivery {
    source: string;
    record_id: string;
    kind: string;
    revision: number;
    observed_at: number;
    expires_at: number;
    roles: string[];
    text: string | null;
}

export type CatalogReceipt = { disclosureId: string; signature: string };

const refused = () => new ServiceUnavailableException('Catalog receipt could not be verified.');

function encoded(value: unknown, length: number): value is string {
    if (typeof value !== 'string' || value.length !== Math.ceil((length * 4) / 3)) return false;
    const bytes = Buffer.from(value, 'base64url');
    return bytes.length === length && bytes.toString('base64url') === value;
}

/** Never silently downgrade a pinned route. Only this public key belongs on the sender. */
export function catalogVerifier(enabled: string | undefined, pin: unknown, organization: string) {
    if (enabled !== 'true' && pin === undefined) return;
    if (enabled !== 'true' || !encoded(pin, 32)) throw refused();
    const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: pin } });
    return (d: CatalogDelivery, reply: unknown): CatalogReceipt => {
        if (!reply || typeof reply !== 'object' || Object.keys(reply).length !== 3) throw refused();
        const { accepted, disclosure_id: id, signature } = reply as Record<string, unknown>;
        if (
            accepted !== true ||
            typeof id !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
            !encoded(signature, 64)
        )
            throw refused();
        // Keep the receiver's field order, including explicit null for a withdrawal.
        const message = JSON.stringify([
            'ever-si/feed-receipt/v1',
            organization,
            id,
            d.source,
            d.record_id,
            d.kind,
            d.revision,
            d.observed_at,
            d.expires_at,
            d.roles,
            d.text,
        ]);
        if (!verify(null, Buffer.from(message), key, Buffer.from(signature, 'base64url')))
            throw refused();
        return { disclosureId: id, signature };
    };
}
