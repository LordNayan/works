import type { WorkSiSource, WorkSiTrainingExample } from '@ever-works/contracts';
import {
    digest,
    siteAssignments,
    matchesOwner,
    type Binding,
    type WorkScope,
    type Settings,
} from './bindings';

export interface TrainingPolicy {
    tokenEnv: string;
    policyEpoch: number;
    expiresAt: number;
    licenses: { sourceRef: string; rightsRef: string }[];
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);
// A newly issued approval must still fit the receiver's strict 24-hour ceiling
// when the issuer is a few seconds ahead. Earlier license deadlines always win.
export function trainingApprovalExpiry(licenseExpiry: number) {
    const clockMarginSeconds = 5;
    return Math.min(nowSeconds() + 86_400 - clockMarginSeconds, licenseExpiry);
}

export const validWork = (id: unknown): id is string =>
    typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);

function validLicense(row: TrainingPolicy['licenses'][number]) {
    return Boolean(
        row &&
        typeof row.sourceRef === 'string' &&
        /^[a-f0-9]{64}$/.test(row.sourceRef) &&
        typeof row.rightsRef === 'string' &&
        /^[a-z0-9]{1,96}$/.test(row.rightsRef),
    );
}

function licenses(value: unknown): value is TrainingPolicy['licenses'] {
    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.length <= 200 &&
        value.every(validLicense) &&
        new Set(value.map((x) => x.sourceRef)).size === value.length
    );
}

function currentPolicy(plan: TrainingPolicy) {
    return (
        Number.isSafeInteger(plan.policyEpoch) &&
        plan.policyEpoch > 0 &&
        Number.isSafeInteger(plan.expiresAt) &&
        plan.expiresAt > nowSeconds()
    );
}

export function policyFor(entry: Record<string, unknown>, env: Settings) {
    if (env.WORK_SI_TRAINING_ENABLED !== 'true' || !validWork(entry.workId)) return;
    const plan = entry.training as TrainingPolicy | undefined;
    if (
        !plan ||
        typeof plan.tokenEnv !== 'string' ||
        !/^WORK_SI_TRAINING_TOKEN_[A-Z0-9_]+$/.test(plan.tokenEnv)
    )
        return;
    if (!currentPolicy(plan) || !licenses(plan.licenses)) return;
    return plan;
}

export function credential(plan: TrainingPolicy, env: Settings) {
    const value = env[plan.tokenEnv];
    if (!value || !/^[a-zA-Z0-9_-]{32,256}$/.test(value)) return;
    // Keep service credentials distinct from signing, visitor, inference and sibling training keys.
    if (
        Object.keys(env).some(
            (name) =>
                name !== plan.tokenEnv &&
                /^(?:WORK_SI_|EVER_COMPANY_SI_)/.test(name) &&
                env[name] === value,
        )
    )
        return;
    return value;
}

function safeExample(text: string) {
    return !/[@<>\u0000-\u001f]|(?:api[ _-]?key|password|secret|access[ _-]?token|bearer)\s*[:= ]|-----BEGIN |(?:sk-|ghp_)[a-zA-Z0-9_-]{10,}/i.test(
        text,
    );
}

export function licensedExamples(binding: Binding, plan: TrainingPolicy, sources: WorkSiSource[]) {
    const blocked = new Set(binding.knowledge?.map((x) => x.itemSlug));
    const grants = new Map(plan.licenses.map((x) => [x.sourceRef, x.rightsRef]));
    const examples: WorkSiTrainingExample[] = [];
    const prompts = new Set<string>();
    for (const source of sources) {
        const sourceRef = digest(source);
        const rightsRef = grants.get(sourceRef);
        if (!rightsRef || blocked.has(source.slug)) continue;
        const prompt = 'What does ' + source.title + ' do?';
        const answer = source.description;
        const normalized = prompt.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
        if (prompts.has(normalized) || !safeExample(prompt + ' ' + answer)) continue;
        prompts.add(normalized);
        examples.push({ sourceRef, classRef: 'directory', rightsRef, prompt, answer });
    }
    return examples;
}

export class TrainingRegistry {
    private readonly entries: Record<string, unknown>[];
    constructor(private readonly env: Settings = process.env) {
        this.entries =
            env.WORK_SI_ENABLED === 'true' ? siteAssignments(env.WORK_SI_PUBLIC_BINDINGS) : [];
    }

    private active(entry: Record<string, unknown>) {
        const plan = policyFor(entry, this.env);
        if (!plan || !credential(plan, this.env)) return;
        return plan;
    }

    policy(work: WorkScope) {
        const entries = this.entries.filter((row) => matchesOwner(row, work));
        if (entries.length !== 1) return;
        const plan = this.active(entries[0]);
        if (
            !plan ||
            this.entries.filter((row) => this.active(row)?.tokenEnv === plan.tokenEnv).length !== 1
        )
            return;
        return plan;
    }

    authorized(workId: string, authorization: string) {
        if (
            typeof authorization !== 'string' ||
            !/^Bearer [a-zA-Z0-9_-]{32,256}$/.test(authorization)
        )
            return false;
        const matches = this.entries.filter((entry) => {
            const plan = this.active(entry);
            return plan && digest(this.env[plan.tokenEnv]) === digest(authorization.slice(7));
        });
        return matches.length === 1 && matches[0].workId === workId;
    }
}
