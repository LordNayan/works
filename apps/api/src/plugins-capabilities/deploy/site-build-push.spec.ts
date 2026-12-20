import type { SiteBuildSecretWrite } from '@ever-works/agent/entities';
import { SiteBuildPush, type SiteBuildGitHub, type SiteBuildKnowledge } from './site-build-push';

const REPOSITORY = 'acme/crm-website';
const KEY = Buffer.from('a key of thirty-two bytes or more');

/** A website repository on GitHub: values stay here, the platform only sees names, times and variables. */
class FakeGitHub implements SiteBuildGitHub {
    now = Date.parse('2026-12-20T10:00:00Z');
    readonly secrets = new Map<string, { value: string; updatedAt: string }>();
    readonly variables = new Map<string, string>();
    readonly calls: string[] = [];
    /** GitHub stores this one and still answers with an error. */
    failNext: string | null = null;

    async listSecrets() {
        return [...this.secrets].map(([name, { updatedAt }]) => ({ name, updatedAt }));
    }

    async listVariables() {
        return [...this.variables].map(([name, value]) => ({ name, value }));
    }

    async setSecret(name: string, value: string) {
        this.calls.push(`set ${name}`);
        this.secrets.set(name, { value, updatedAt: this.clock() });
        if (this.failNext === name) {
            this.failNext = null;
            throw new Error('502');
        }
        return { respondedAt: new Date(this.now).toUTCString() };
    }

    async deleteSecret(name: string) {
        this.calls.push(`delete ${name}`);
        return this.secrets.delete(name);
    }

    async setVariable(name: string, value: string, exists?: boolean) {
        this.calls.push(`variable ${name} exists=${exists}`);
        this.variables.set(name, value);
    }

    async deleteVariable(name: string) {
        this.calls.push(`delete variable ${name}`);
        return this.variables.delete(name);
    }

    /** GitHub's time, in whole seconds. */
    clock(): string {
        return new Date(this.now).toISOString().replace(/\.\d+Z$/, 'Z');
    }

    later(ms: number): void {
        this.now += ms;
    }
}

describe('SiteBuildPush', () => {
    let github: FakeGitHub;
    let recorded: Record<string, SiteBuildSecretWrite>;

    beforeEach(() => {
        github = new FakeGitHub();
        recorded = {};
    });

    const knowledge = async (
        extra: Partial<SiteBuildKnowledge> = {},
    ): Promise<SiteBuildKnowledge> => ({
        repository: REPOSITORY,
        key: KEY,
        recorded,
        secretTimes: new Map((await github.listSecrets()).map((s) => [s.name, s.updatedAt])),
        variables: new Map((await github.listVariables()).map((v) => [v.name, v.value])),
        ...extra,
    });

    /** One deploy: its calls, and its record kept for the next one. */
    async function deploy(
        write: (push: SiteBuildPush) => Promise<unknown>,
        extra?: Partial<SiteBuildKnowledge>,
    ): Promise<string[]> {
        github.calls.length = 0;
        const push = new SiteBuildPush(github, await knowledge(extra));
        await write(push);
        await push.settle();
        recorded = push.record();
        github.later(60_000);
        return [...github.calls];
    }

    describe('secrets', () => {
        const token = (value: string) => (push: SiteBuildPush) =>
            push.setSecret('K8S_TOKEN', value);

        it('writes a secret once, and again only when its value changed', async () => {
            expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
            expect(await deploy(token('v1'))).toEqual([]);
            expect(await deploy(token('v1'))).toEqual([]);
            expect(await deploy(token('v2'))).toEqual(['set K8S_TOKEN']);
            expect(github.secrets.get('K8S_TOKEN')?.value).toBe('v2');
            expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
        });

        it('keeps neither the value nor a hash a guess can be checked against', async () => {
            await deploy(token('true'));
            const first = recorded.K8S_TOKEN.hash;
            expect(JSON.stringify(recorded)).not.toContain('true');

            await deploy(token('true'), { key: Buffer.from('another key'), recorded: {} });
            expect(recorded.K8S_TOKEN.hash).not.toBe(first);
            await deploy(token('true'), { repository: 'acme/other', recorded: {} });
            expect(recorded.K8S_TOKEN.hash).not.toBe(first);
        });

        it('writes everything again after the key of the hashes changed', async () => {
            await deploy(token('v1'));
            expect(await deploy(token('v1'), { key: Buffer.from('another key') })).toEqual([
                'set K8S_TOKEN',
            ]);
        });

        it('writes a secret someone deleted on GitHub', async () => {
            await deploy(token('v1'));
            github.secrets.delete('K8S_TOKEN');
            expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
        });

        it('writes a secret someone set by hand since, right after the deploy or much later', async () => {
            for (const wait of [5_000, 24 * 60 * 60_000]) {
                await deploy(token('v1'));
                github.later(wait - 60_000);
                github.secrets.set('K8S_TOKEN', { value: 'by hand', updatedAt: github.clock() });
                github.later(60_000);
                expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
                expect(github.secrets.get('K8S_TOKEN')?.value).toBe('v1');
            }
        });

        it('writes to another repository that took the name, though it has an older secret', async () => {
            await deploy(token('v1'));
            github.secrets.set('K8S_TOKEN', { value: 'theirs', updatedAt: '2025-01-01T00:00:00Z' });
            expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
        });

        it('writes again after a write that failed, though GitHub may have stored it', async () => {
            await deploy(token('v1'));
            github.failNext = 'K8S_TOKEN';
            await deploy((push) => expect(token('v2')(push)).rejects.toThrow('502'));
            expect(recorded).toEqual({});
            expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
            expect(github.secrets.get('K8S_TOKEN')?.value).toBe('v1');
        });

        it('writes everything when the list of secrets could not be read', async () => {
            await deploy(token('v1'));
            expect(await deploy(token('v1'), { secretTimes: null })).toEqual(['set K8S_TOKEN']);
            expect(await deploy(token('v1'))).toEqual([]);
        });

        it('writes everything, and records nothing, when nothing is known', async () => {
            await deploy(token('v1'));
            github.calls.length = 0;
            const push = new SiteBuildPush(github);
            await token('v1')(push);
            expect(github.calls).toEqual(['set K8S_TOKEN']);
            expect(push.record()).toEqual({});
        });

        it('always writes a value made for this deploy, even an equal one', async () => {
            const bootstrap = (push: SiteBuildPush) =>
                push.setSecret('GH_TOKEN', 'same', { always: true });
            expect(await deploy(bootstrap)).toEqual(['set GH_TOKEN']);
            expect(recorded).toEqual({});
            expect(await deploy(bootstrap)).toEqual(['set GH_TOKEN']);
        });

        it('compares with what this deploy wrote when it writes a name twice', async () => {
            await deploy(token('v1'));
            const calls = await deploy(async (push) => {
                await token('v2')(push);
                await token('v1')(push);
                await token('v1')(push);
            });
            expect(calls).toEqual(['set K8S_TOKEN', 'set K8S_TOKEN']);
            expect(github.secrets.get('K8S_TOKEN')?.value).toBe('v1');
            expect(await deploy(token('v1'))).toEqual([]);
        });

        it('does not record a name it wrote twice at the same time', async () => {
            await deploy((push) => Promise.all([token('v1')(push), token('v2')(push)]));
            expect(recorded).toEqual({});
        });

        it("does not record a write GitHub's answer did not date", async () => {
            jest.spyOn(github, 'setSecret').mockResolvedValue(undefined as never);
            await deploy(token('v1'));
            expect(recorded).toEqual({});
        });

        it('waits for a write that a failed step left running before it gives its record', async () => {
            let land: () => void = () => undefined;
            jest.spyOn(github, 'setSecret').mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        land = () => resolve({ respondedAt: new Date(github.now).toUTCString() });
                    }),
            );
            const push = new SiteBuildPush(github, await knowledge());
            void push.setSecret('SLOW', 'v1');

            let settled = false;
            const settling = push.settle().then(() => (settled = true));
            await new Promise((resolve) => setImmediate(resolve));
            expect(settled).toBe(false);

            land();
            await settling;
            expect(Object.keys(push.record())).toEqual(['SLOW']);
        });

        it('deletes only a secret GitHub has', async () => {
            await deploy(token('v1'));
            const calls = await deploy(async (push) => {
                await expect(push.deleteSecret('K8S_KUBE_CONTEXT')).resolves.toBe(false);
                await expect(push.deleteSecret('K8S_TOKEN')).resolves.toBe(true);
            });
            expect(calls).toEqual(['delete K8S_TOKEN']);
            expect(recorded).toEqual({});
            expect(await deploy(token('v1'))).toEqual(['set K8S_TOKEN']);
        });

        it('asks GitHub to delete a secret when the list could not be read', async () => {
            const calls = await deploy((push) => push.deleteSecret('K8S_TOKEN'), {
                secretTimes: null,
            });
            expect(calls).toEqual(['delete K8S_TOKEN']);
        });
    });

    describe('variables', () => {
        const siteUrl = (value: string) => (push: SiteBuildPush) =>
            push.setVariable('SITE_URL', value);

        it('writes a variable only when GitHub holds another value, or none', async () => {
            expect(await deploy(siteUrl('https://a'))).toEqual(['variable SITE_URL exists=false']);
            expect(await deploy(siteUrl('https://a'))).toEqual([]);
            expect(await deploy(siteUrl('https://b'))).toEqual(['variable SITE_URL exists=true']);

            github.variables.set('SITE_URL', 'by hand');
            expect(await deploy(siteUrl('https://b'))).toEqual(['variable SITE_URL exists=true']);
        });

        it('deletes only a variable GitHub has', async () => {
            const remove = (push: SiteBuildPush) => push.deleteVariable('SITE_URL');
            expect(await deploy(remove)).toEqual([]);
            github.variables.set('SITE_URL', 'https://a');
            expect(await deploy(remove)).toEqual(['delete variable SITE_URL']);
        });

        it('does not trust the list for a variable this deploy already changed', async () => {
            github.variables.set('SITE_URL', 'https://a');
            const calls = await deploy(async (push) => {
                await siteUrl('https://b')(push);
                await siteUrl('https://a')(push);
            });
            expect(calls).toHaveLength(2);
            expect(github.variables.get('SITE_URL')).toBe('https://a');
        });

        it('writes and deletes as before when the list could not be read', async () => {
            const calls = await deploy(
                async (push) => {
                    await siteUrl('https://a')(push);
                    await push.deleteVariable('OTHER');
                },
                { variables: null },
            );
            expect(calls).toEqual(['variable SITE_URL exists=undefined', 'delete variable OTHER']);
        });
    });
});
