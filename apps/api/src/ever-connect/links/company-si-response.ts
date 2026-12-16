import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { CatalogClockSkew } from './company-si-feed';
export const unavailable = () =>
    new ServiceUnavailableException('Company SI could not complete this request.');

async function retryClock(response: Response, wait: string) {
    if (wait !== '1' && wait !== '2' && wait !== '3') return;
    const reason = await boundedJson<{ code?: string }>(response, 1024);
    if (reason?.code !== 'future_observation') throw unavailable();
    throw new CatalogClockSkew(wait === '1' ? 1 : wait === '2' ? 2 : 3);
}
function observedTime(signed: boolean, body?: object) {
    const delivery = signed ? (body as { delivery?: object })?.delivery : body;
    return (delivery as { observed_at?: number })?.observed_at;
}
export async function checkCatalogClock(response: Response, endpoint: string, body?: object) {
    const signed = endpoint.endsWith('/v1/ingest/confirmations');
    if (response.status === 422 && (signed || endpoint.endsWith('/v1/ingest/deliveries'))) {
        const observed = observedTime(signed, body);
        if (typeof observed !== 'number' || !Number.isSafeInteger(observed)) return;
        const wait = response.headers.get('retry-after');
        if (wait !== null) return retryClock(response, wait);
        if (signed) return;
        // Older receivers can only signal a single second via their HTTP Date header.
        const clock = Date.parse(response.headers.get('date') ?? '');
        if (observed * 1000 === clock + 1000) {
            await response.body?.cancel();
            throw new CatalogClockSkew(1);
        }
    }
}

export async function responseJson<T>(response: Response): Promise<T> {
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        if (response.status === 409)
            throw new ConflictException('Refresh Company SI settings before changing them.');
        throw unavailable();
    }
    return boundedJson<T>(response, 131072);
}

export async function boundedJson<T>(response: Response, limit: number): Promise<T> {
    if (!response.body) throw unavailable();
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) {
            await reader.cancel();
            throw unavailable();
        }
        chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
