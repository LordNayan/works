import type { CorsOptionsDelegate } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';

/** One policy per route. Never give the anonymous endpoint session CORS headers. */
export function applicationCors(
    dashboard: readonly string[],
    approved: (origin: string) => boolean,
): CorsOptionsDelegate<Request> {
    return (req, done) => {
        const path = req.path.toLowerCase().replace(/\/$/, '');
        const origin = req.headers.origin;
        const manifest = path === '/api/work-si/manifest';
        if (manifest || path === '/api/work-si/ask') {
            return done(null, {
                origin: Boolean(origin && approved(origin)),
                methods: manifest ? ['GET'] : ['POST'],
                allowedHeaders: ['Content-Type'],
                credentials: false,
            });
        }
        if (path === '/api/work-si/public-evidence' || path === '/api/work-si/training-material')
            return done(null, { origin: false });
        const allowed = Boolean(origin && dashboard.includes(origin));
        done(null, {
            origin: allowed,
            credentials: allowed,
            methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
            allowedHeaders: ['Content-Type', 'Authorization'],
        });
    };
}
