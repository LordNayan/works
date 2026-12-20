import { createVerify, generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const GITHUB_API = 'https://api.github.com';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** A throwaway key: the fake accepts an App JWT only when this key signed it. */
export const FAKE_APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
export const FAKE_APP_ID = '424242';

export interface RecordedRequest {
    readonly method: string;
    readonly path: string;
    /** The bearer token the call carried. */
    readonly token: string;
}

type Answer = { status: number; body: unknown };

/**
 * A GitHub that knows one App and its installations, on a local port. `install()` sends every
 * `https://api.github.com` request of this process to it, so the real client code runs over HTTP
 * and no test can reach GitHub.
 */
export class FakeGitHubAppServer {
    readonly requests: RecordedRequest[] = [];
    /** Organization login to installation id. */
    readonly installations = new Map<string, number>();
    readonly suspended = new Set<string>();
    /** Set to make every token request answer this status. */
    mintStatus: number | null = null;
    tokenLifeMs = 60 * 60_000;
    /** Answers for the calls that are not the App's own. */
    respond: (request: RecordedRequest) => Answer = () => ({ status: 404, body: {} });

    private server?: Server;
    private readonly realFetch = globalThis.fetch;
    private mints = 0;

    async install(): Promise<void> {
        this.server = createServer((request, response) => this.handle(request, response));
        await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
        const { port } = this.server.address() as AddressInfo;
        globalThis.fetch = (input, init) => {
            const url = String(input);
            if (!url.startsWith(GITHUB_API)) {
                throw new Error(`Unexpected request to ${url}`);
            }
            return this.realFetch(url.replace(GITHUB_API, `http://127.0.0.1:${port}`), init);
        };
    }

    async uninstall(): Promise<void> {
        globalThis.fetch = this.realFetch;
        this.server?.closeAllConnections();
        await new Promise<void>((resolve) => this.server?.close(() => resolve()));
    }

    /** The calls that asked for an installation token. */
    tokenRequests(): RecordedRequest[] {
        return this.requests.filter((request) => request.path.endsWith('/access_tokens'));
    }

    private handle(request: IncomingMessage, response: ServerResponse): void {
        const recorded: RecordedRequest = {
            method: request.method ?? '',
            path: request.url ?? '',
            token: (request.headers.authorization ?? '').replace(/^Bearer /, ''),
        };
        this.requests.push(recorded);
        request.resume();
        request.on('end', () => {
            const answer = this.answer(recorded);
            response.writeHead(answer.status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(answer.body));
        });
    }

    private answer(request: RecordedRequest): Answer {
        const lookup = /^\/orgs\/([^/]+)\/installation$/.exec(request.path);
        if (lookup) return this.lookUp(request, lookup[1]);
        const isTokenRequest = /^\/app\/installations\/\d+\/access_tokens$/.test(request.path);
        if (isTokenRequest) return this.mint(request);
        return this.respond(request);
    }

    private lookUp(request: RecordedRequest, organization: string): Answer {
        if (!isSignedByTheApp(request.token)) return { status: 401, body: {} };
        const id = this.installations.get(organization);
        if (!id) return { status: 404, body: { message: 'Not Found' } };
        const suspendedAt = this.suspended.has(organization) ? '2026-12-01T00:00:00Z' : null;
        return { status: 200, body: { id, suspended_at: suspendedAt } };
    }

    private mint(request: RecordedRequest): Answer {
        if (!isSignedByTheApp(request.token)) return { status: 401, body: {} };
        if (this.mintStatus) {
            return { status: this.mintStatus, body: { message: 'secret detail from GitHub' } };
        }
        this.mints += 1;
        const installationId = request.path.split('/')[3];
        return {
            status: 201,
            body: {
                token: `ghs_fake_${installationId}_${this.mints}`,
                expires_at: new Date(Date.now() + this.tokenLifeMs).toISOString(),
            },
        };
    }
}

function isSignedByTheApp(jwt: string): boolean {
    const [header, payload, signature] = jwt.split('.');
    if (!signature) return false;
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${payload}`);
    const isSigned = verifier.verify(publicKey, Buffer.from(signature, 'base64url'));
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return isSigned && claims.iss === FAKE_APP_ID;
}
