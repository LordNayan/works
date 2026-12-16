// Only the two authenticated Company SI events are part of this protocol.
export type Run = {
    run: string;
    status: 'running' | 'failed' | 'completed' | 'stopped';
    answer?: string;
    evidence?: Array<{ source: string; record_id: string; observed_at: number }>;
    unknowns?: string[];
};

const invalid = () => new Error('Invalid Company SI event.');
const maxBytes = 131072;
const safeId = (s: unknown) =>
    typeof s === 'string' && s !== '.' && s !== '..' && /^[a-zA-Z0-9._-]{1,160}$/.test(s);

function parse(block: string, id: string, progressSeen: boolean): Run {
    const fields = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
        const match = /^(id|event|data): ?([^\r\n]*)$/.exec(line);
        if (!match || fields.has(match[1])) throw invalid();
        fields.set(match[1], match[2]);
    }
    const data = fields.get('data');
    if (!data || fields.get('event') !== 'run') throw invalid();
    const run: Run = JSON.parse(data);
    if (
        run?.run !== id ||
        !Array.isArray(run.evidence) ||
        !Array.isArray(run.unknowns) ||
        Object.keys(run).some(
            (key) => !['run', 'status', 'answer', 'evidence', 'unknowns'].includes(key),
        )
    )
        throw invalid();
    if (fields.get('id') === '1') {
        if (
            progressSeen ||
            run.status !== 'running' ||
            'answer' in run ||
            run.evidence.length ||
            run.unknowns.length
        )
            throw invalid();
    } else if (
        fields.get('id') !== '2' ||
        !['completed', 'stopped', 'failed'].includes(run.status)
    ) {
        throw invalid();
    }
    if (run.status === 'completed') {
        const { answer, evidence, unknowns } = run;
        if (evidence.length === 0) {
            if ('answer' in run || unknowns.length !== 1 || unknowns[0] !== 'no_current_evidence')
                throw invalid();
        } else if (
            typeof answer !== 'string' ||
            !answer.trim() ||
            answer.length > 16000 ||
            unknowns.length ||
            evidence.length > 12 ||
            evidence.some(
                (row) =>
                    !row ||
                    !safeId(row.source) ||
                    !safeId(row.record_id) ||
                    !Number.isSafeInteger(row.observed_at) ||
                    row.observed_at <= 0 ||
                    Object.keys(row).length !== 3,
            )
        )
            throw invalid();
    }
    return run;
}

/** A complete progress-only response permits one authorized resume. Never return partial content. */
export async function readCompanyStream(
    response: Response,
    runId: string,
    resumed: boolean,
    recheck: () => Promise<void>,
): Promise<Run | undefined> {
    const reader = response.body?.getReader();
    if (!reader) throw invalid();
    try {
        if (
            response.status !== 200 ||
            response.redirected ||
            response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
                'text/event-stream' ||
            response.headers.get('cache-control') !== 'no-store'
        )
            throw invalid();
        const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
        let progress = resumed;
        let result: Run | undefined;
        let bytes = 0;
        let buffer = '';
        const separator = /\r?\n\r?\n/g;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                buffer += decoder.decode();
                if (buffer || (!result && (resumed || !progress))) throw invalid();
                return result;
            }
            bytes += value.byteLength;
            if (bytes > maxBytes || result) throw invalid();
            separator.lastIndex = Math.max(0, buffer.length - 3);
            buffer += decoder.decode(value, { stream: true });
            for (;;) {
                const end = separator.exec(buffer);
                if (!end) break;
                if (result) throw invalid();
                const run = parse(buffer.slice(0, end.index), runId, progress);
                buffer = buffer.slice(separator.lastIndex);
                separator.lastIndex = 0;
                if (run.status === 'running') {
                    await recheck();
                    progress = true;
                } else {
                    result = run;
                }
            }
        }
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}
