import type { RequestHandler } from 'express';

/** Cross-origin access is limited to the anonymous route. No credentials or wildcard. */
export function visitorCors(approved: (origin: string) => boolean): RequestHandler {
    return (req, res, next) => {
        if (req.path !== '/api/work-si/ask') return next();
        res.vary('Origin');
        const origin = req.headers.origin;
        if (!origin || !approved(origin)) {
            res.status(404).end();
            return;
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
            res.setHeader('Access-Control-Allow-Methods', 'POST');
            res.status(204).end();
            return;
        }
        next();
    };
}
