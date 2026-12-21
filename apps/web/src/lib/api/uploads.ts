/**
 * Client-side helper for the dashboard's broader file-upload endpoint
 * (`POST /api/uploads/file`). Uses XHR rather than `fetch` so we can
 * surface per-byte progress to the UI — the marketing site does the
 * same in its `LandingPromptForm`, and the PromptComposer mirrors that
 * UX.
 *
 * Response shape matches the backend `UploadResult` (see
 * `apps/api/src/uploads/uploads.service.ts`):
 *
 *   {
 *     id:        string;  // sha256 of the uploaded bytes
 *     url:       string;  // API-routed serve URL (`/api/uploads/<userId>/<filename>`)
 *     filename:  string;  // canonical storage filename (`<sha256>.<ext>`)
 *     size:      number;
 *     mimeType:  string;  // declared MIME echoed back (text + Office files)
 *     hash:      string;  // same as `id`
 *     key?:      string;  // opaque backend storage key
 *   }
 */

import { applyBrowserWorkspaceScope } from './browser-api';

export interface UploadResult {
    readonly id: string;
    readonly url: string;
    readonly filename: string;
    readonly size: number;
    readonly mimeType: string;
    readonly hash: string;
    readonly key?: string;
}

export interface UploadFileOptions {
    /**
     * Called repeatedly with the upload progress (0–100 integer
     * percentage). Wired to `xhr.upload.onprogress` so each callback
     * fires when the browser has flushed another chunk to the wire.
     */
    onProgress?: (percent: number) => void;
    /**
     * When provided, scopes the upload to the given Work. Only matters
     * for backends that route per Work (today: `github-storage` in
     * `data-repo` mode). Other backends ignore it. Most PromptComposer
     * callers don't need this — we're always uploading before any
     * entity exists.
     */
    workId?: string;
    /** Abort signal — cancels the upload mid-flight. */
    signal?: AbortSignal;
}

/**
 * Why an upload failed. `server` means the API worded the refusal itself
 * (`message` is its text); the others are this module's own failures.
 */
export type UploadErrorReason =
    | 'aborted'
    | 'invalidScope'
    | 'network'
    | 'timeout'
    | 'malformed'
    | 'invalidResponse'
    | 'rejected'
    | 'server';

/**
 * `message` stays English for logs; screens word the failure from `reason`
 * and the API's refusal `code` (`FileTooLarge`, `MimeNotAllowed`, ...).
 */
export class UploadError extends Error {
    readonly status: number;
    readonly reason: UploadErrorReason;
    readonly code?: string;
    constructor(
        message: string,
        status: number,
        reason: UploadErrorReason = 'server',
        code?: string,
    ) {
        super(message);
        this.name = 'UploadError';
        this.status = status;
        this.reason = reason;
        this.code = code;
    }
}

/** A non-2xx answer: the API's own message and code when its body carries them. */
function refusalError(rawText: string, status: number): UploadError {
    let body: { message?: unknown; code?: unknown } | null = null;
    try {
        body = JSON.parse(rawText) as { message?: unknown; code?: unknown } | null;
    } catch {
        /* non-JSON; keep the generic message */
    }
    const code = typeof body?.code === 'string' ? body.code : undefined;
    if (typeof body?.message === 'string') {
        return new UploadError(body.message, status, 'server', code);
    }
    return new UploadError(`Upload failed (${status})`, status, 'rejected', code);
}

/**
 * Upload a single file via `POST /api/uploads/file` (the web proxy
 * forwards to the NestJS endpoint with the auth cookie translated to a
 * Bearer token). Returns the canonical reference shape.
 *
 * Throws `UploadError` on non-2xx — the upstream body is parsed for a
 * `{ message }` field where available so the UI can show the right
 * 400 / 413 / 415 messaging from the server.
 */
export function uploadFile(file: File, opts?: UploadFileOptions): Promise<UploadResult> {
    const { onProgress, workId, signal } = opts ?? {};

    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new UploadError('Upload aborted', 0, 'aborted'));
            return;
        }

        // The BFF fails closed without the tab's workspace selector. Resolve
        // it before touching the XHR so a malformed tab path is this module's
        // own error type rather than a generic throw inside the executor.
        let scopeHeaders: Headers;
        try {
            scopeHeaders = applyBrowserWorkspaceScope();
        } catch {
            reject(new UploadError('Invalid workspace scope', 0, 'invalidScope'));
            return;
        }

        const form = new FormData();
        form.append('file', file, file.name);

        const url = workId
            ? `/api/uploads/file?workId=${encodeURIComponent(workId)}`
            : '/api/uploads/file';

        // eslint-disable-next-line no-restricted-syntax -- selector set below via applyBrowserWorkspaceScope + setRequestHeader (EW-788)
        const xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        // setRequestHeader is only legal between open() and send(). Content-Type
        // is deliberately NOT set here: the browser generates the multipart
        // boundary for the FormData body.
        scopeHeaders.forEach((value, name) => xhr.setRequestHeader(name, value));
        // Never send cookies on the upload bytes path itself — the proxy
        // route on the Next.js side reads our session cookie and forwards
        // a Bearer header. `xhr.withCredentials = false` keeps the cross-
        // origin story clean if the API is ever served from another host.
        xhr.withCredentials = false;

        if (onProgress && xhr.upload) {
            xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable) {
                    onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
                }
            };
        }

        xhr.onload = () => {
            const status = xhr.status;
            const rawText = xhr.responseText || '';
            if (status < 200 || status >= 300) {
                reject(refusalError(rawText, status));
                return;
            }
            try {
                const body = JSON.parse(rawText) as UploadResult;
                if (!body || typeof body.id !== 'string') {
                    reject(
                        new UploadError(
                            'Upload succeeded but response was malformed',
                            status,
                            'malformed',
                        ),
                    );
                    return;
                }
                resolve(body);
            } catch {
                reject(
                    new UploadError(
                        'Upload response was not valid JSON',
                        status,
                        'invalidResponse',
                    ),
                );
            }
        };
        xhr.onerror = () => reject(new UploadError('Network error during upload', 0, 'network'));
        xhr.onabort = () => reject(new UploadError('Upload aborted', 0, 'aborted'));
        xhr.ontimeout = () => reject(new UploadError('Upload timed out', 0, 'timeout'));

        if (signal) {
            const onAbort = () => {
                try {
                    xhr.abort();
                } catch {
                    /* noop */
                }
            };
            signal.addEventListener('abort', onAbort, { once: true });
        }

        xhr.send(form);
    });
}
