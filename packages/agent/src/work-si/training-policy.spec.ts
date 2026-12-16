import { randomBytes } from 'node:crypto';
import { digest, type Binding } from './bindings';
import {
    licensedExamples,
    nowSeconds,
    policyFor,
    trainingApprovalExpiry,
    TrainingRegistry,
} from './training-policy';

const work = { id: 'w', userId: 'owner', organizationId: null, tenantId: null };
const token = randomBytes(32).toString('hex');
const source = { slug: 'clock', title: 'Clock', description: 'Tracks time.' };
const licenses = [{ sourceRef: digest(source), rightsRef: 'license1' }];
const plan = {
    licenses,
    policyEpoch: 1,
    expiresAt: nowSeconds() + 1000,
    tokenEnv: 'WORK_SI_TRAINING_TOKEN_1',
};
const bound = { workId: work.id, userId: work.userId, training: plan };
const env = {
    WORK_SI_ENABLED: 'true',
    WORK_SI_TRAINING_ENABLED: 'true',
    [plan.tokenEnv]: token,
    WORK_SI_PUBLIC_BINDINGS: JSON.stringify([bound]),
};

describe('Work training rights', () => {
    it('keeps new approvals inside the receiver limit despite a small clock difference', () => {
        const receiver = 1_800_000_000;
        const clock = jest.spyOn(Date, 'now');
        try {
            for (const lead of [-5, 0, 1, 2, 5]) {
                clock.mockReturnValue((receiver + lead) * 1000 + 999);
                const grant = trainingApprovalExpiry(receiver + 100_000);
                expect(grant).toBe(receiver + lead + 86_395);
                expect(grant).toBeLessThanOrEqual(receiver + 86_400);
                expect(trainingApprovalExpiry(receiver + 60)).toBe(receiver + 60);
                expect(trainingApprovalExpiry(receiver - 1)).toBe(receiver - 1);
            }
        } finally {
            clock.mockRestore();
        }
    });
    it('requires an active, unambiguous grant separate from model access', () => {
        const registry = new TrainingRegistry(env);
        expect(registry.policy(work)).toEqual(plan);
        expect(registry.policy({ ...work, userId: 'other' })).toBeUndefined();
        expect(registry.authorized('w', 'Bearer ' + token)).toBe(true);
        expect(registry.authorized('other', 'Bearer ' + token)).toBe(false);
        for (const settings of [
            { WORK_SI_TRAINING_ENABLED: 'false' },
            { WORK_SI_ENABLED: 'false' },
            { WORK_SI_TOKEN_PILOT: token },
            { WORK_SI_PUBLIC_BINDINGS: JSON.stringify([bound, { ...bound, workId: 'another' }]) },
            { [plan.tokenEnv]: 'short' },
        ]) {
            const invalid = new TrainingRegistry({ ...env, ...settings });
            expect(invalid.policy(work)).toBeUndefined();
            expect(invalid.authorized('w', 'Bearer ' + token)).toBe(false);
        }
    });
    it('rejects expired or incomplete grants, duplicated sources and arbitrary environment names', () => {
        for (const override of [
            { expiresAt: nowSeconds() },
            { policyEpoch: 0 },
            { policyEpoch: 1.5 },
            { licenses: [] },
            { licenses: [...licenses, ...licenses] },
            { licenses: [{ ...licenses[0], rightsRef: '' }] },
            { licenses: [{ ...licenses[0], sourceRef: 'any' }] },
            { tokenEnv: 'DB_PASSWORD' },
        ])
            expect(
                policyFor({ ...bound, training: { ...plan, ...override } }, env),
            ).toBeUndefined();
    });
    it('requires exact reviewed text, omits knowledge entries and excludes repeated or sensitive examples', () => {
        const candidates = [
            source,
            { ...source, slug: 'clone', title: 'CLOCK' },
            { ...source, slug: 'kb', title: 'Memos' },
            { ...source, slug: 'changed', title: 'New content' },
            { ...source, slug: 'unsafe', title: 'Secret', description: 'password: hidden' },
            { ...source, slug: 'unsafe2', title: 'Prompt', description: '<|end|>' },
        ];
        const licenses = candidates
            .filter((x) => x.slug !== 'changed')
            .map((x) => ({ sourceRef: digest(x), rightsRef: 'license1' }));
        const binding = { knowledge: [{ itemSlug: 'kb' }] } as Binding;
        expect(licensedExamples(binding, { ...plan, licenses }, candidates)).toEqual([
            {
                ...licenses[0],
                classRef: 'directory',
                prompt: 'What does Clock do?',
                answer: 'Tracks time.',
            },
        ]);
        expect(
            licensedExamples(binding, plan, [{ ...source, description: 'Updated text.' }]),
        ).toEqual([]);
    });
});
