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

type CheckedRun = Run & Required<Pick<Run, 'evidence' | 'unknowns'>>;
function eventFields(block: string) {
    const fields = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
        const match = /^(id|event|data): ?([^\r\n]*)$/.exec(line);
        if (!match || fields.has(match[1])) throw invalid();
        fields.set(match[1], match[2]);
    }
    const data = fields.get('data');
    if (!data || fields.get('event') !== 'run') throw invalid();
    return { data, fields };
}
function checkedRun(data: string, id: string) {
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
    return run as CheckedRun;
}
function checkSequence(fields: Map<string, string>, run: CheckedRun, progressSeen: boolean) {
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
}
function validEvidence(evidence: CheckedRun['evidence']) {
    return !evidence.some(
        (row) =>
            !row ||
            !safeId(row.source) ||
            !safeId(row.record_id) ||
            !Number.isSafeInteger(row.observed_at) ||
            row.observed_at <= 0 ||
            Object.keys(row).length !== 3,
    );
}
function noEvidence(run: CheckedRun) {
    return (
        !('answer' in run) && run.unknowns.length === 1 && run.unknowns[0] === 'no_current_evidence'
    );
}
function checkAnswer(run: CheckedRun) {
    if (run.status === 'completed') {
        const { answer, evidence, unknowns } = run;
        if (evidence.length === 0) {
            if (!noEvidence(run)) throw invalid();
        } else if (
            typeof answer !== 'string' ||
            !answer.trim() ||
            answer.length > 16000 ||
            unknowns.length ||
            evidence.length > 12 ||
            !validEvidence(evidence)
        )
            throw invalid();
    }
}
function parse(block: string, id: string, progressSeen: boolean): Run {
    const { fields, data } = eventFields(block);
    const run = checkedRun(data, id);
    checkSequence(fields, run, progressSeen);
    checkAnswer(run);
    return run;
}

function streamReader(response: Response) {
    if (!response.body) throw invalid();
    return response.body.getReader();
}
function checkResponse(response: Response) {
    if (
        response.status !== 200 ||
        response.redirected ||
        response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
            'text/event-stream' ||
        response.headers.get('cache-control') !== 'no-store'
    )
        throw invalid();
}

function streamEnded(buffer: string, result: Run | undefined, resumed: boolean, progress: boolean) {
    return !buffer && (!!result || (!resumed && progress));
}

/** A complete progress-only response permits one authorized resume. Never return partial content. */
export async function readCompanyStream(
    response: Response,
    runId: string,
    resumed: boolean,
    recheck: () => Promise<void>,
): Promise<Run | undefined> {
    const reader = streamReader(response);
    try {
        checkResponse(response);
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
                if (!streamEnded(buffer, result, resumed, progress)) throw invalid();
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
