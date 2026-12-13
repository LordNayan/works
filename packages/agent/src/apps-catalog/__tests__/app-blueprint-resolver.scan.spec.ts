import {
    APP_BLUEPRINT_INDEX_MAX_PAGES,
    APP_BLUEPRINT_SPEC_PATH,
    APP_BLUEPRINT_TEMPLATE_METADATA_PATH,
    APP_BLUEPRINT_TOPIC,
    AppBlueprintResolverService,
    templateMetadataUpstreams,
} from '../app-blueprint-resolver.service';

/**
 * APW-03 — the two resolver additions this change makes:
 *
 *  - the **scan** (resolution-spec §3 step 3): an upstream whose Blueprint is not named
 *    after it resolves through the `source.repo` / `source.aliases` its Blueprint
 *    repository declares in `.works/template.yml` — `ever-co/gauzy` and its former name
 *    `ever-co/ever-gauzy` both reach `ever-works/ever-gauzy-template`;
 *  - the **pin** (`catalog.md` §1.3): the apply reads a release AT the commit its
 *    `v<version>` tag points to and reports that sha.
 *
 * The facade is a jest double keyed by repository name, path and ref; nothing touches a
 * network.
 */

const HEAD_SHA = '12e8392383b935757aa62b54cccec1d82d234f62';
const TAG_SHA = '128208915eceedb0fe66b95750a2e339cb0b759c';

function blueprintYaml(id: string, version = '0.1.0'): string {
    return [
        'version: 2',
        'kind: app',
        `name: ${id}`,
        'spec:',
        '  blueprint:',
        `    id: ${id}`,
        `    version: ${version}`,
        `    repo: ever-works/${id}-template`,
        `    sha: '${'0'.repeat(40)}'`,
        '  license:',
        '    spdx: AGPL-3.0-only',
        '  display:',
        `    name: '${id}'`,
        '',
    ].join('\n');
}

/** `ever-works/ever-gauzy-template`'s `.works/template.yml`, as committed. */
const GAUZY_TEMPLATE_YML = [
    'schemaVersion: 1',
    'kind: app',
    'shape: metadata-only',
    'source:',
    '  repo: ever-co/gauzy',
    '  defaultBranch: develop',
    '  aliases: [ever-co/ever-gauzy]',
    '  refs: { branches: [develop] }',
    '',
].join('\n');

const CAL_TEMPLATE_YML = [
    'schemaVersion: 1',
    'kind: app',
    'shape: metadata-only',
    'source:',
    '  repo: calcom/cal.diy',
    '  aliases: [calcom/cal.com]',
    '',
].join('\n');

function repository(name: string, overrides: Record<string, unknown> = {}) {
    return {
        owner: 'ever-works',
        name,
        fullName: `ever-works/${name}`,
        defaultBranch: 'main',
        isPrivate: false,
        visibility: 'public',
        url: `https://github.com/ever-works/${name}`,
        cloneUrl: `https://github.com/ever-works/${name}.git`,
        topics: [APP_BLUEPRINT_TOPIC],
        permissions: { admin: false, maintain: false, push: false, triage: false, pull: true },
        ...overrides,
    };
}

interface FacadeInput {
    /** Repositories by name; the listing answers all of them. */
    repositories?: Record<string, ReturnType<typeof repository>>;
    /** Files by `name::path::ref` (`ref` = `*` for "any ref"). */
    files?: Record<string, string>;
    /** Tag ⇒ commit, by `name::tag`. */
    tags?: Record<string, string>;
    heads?: Record<string, string>;
    /** Omit the organization listing (an older facade, a bare test graph). */
    noListing?: boolean;
    listingError?: Error;
}

function facade(input: FacadeInput = {}) {
    const repositories = input.repositories ?? {};
    const getRepository = jest.fn(async (_o: string, name: string) => repositories[name] ?? null);
    const getFileContent = jest.fn(
        async (_o: string, name: string, path: string, _opts: unknown, ref?: string) => {
            const content =
                input.files?.[`${name}::${path}::${ref}`] ?? input.files?.[`${name}::${path}::*`];
            return content === undefined ? null : { content, encoding: 'utf-8' };
        },
    );
    const getLatestCommit = jest.fn(async (_o: string, name: string) =>
        input.heads?.[name] ? { sha: input.heads[name] } : null,
    );
    const getCommitShaForRef = jest.fn(
        async (_o: string, name: string, ref: string) => input.tags?.[`${name}::${ref}`] ?? null,
    );
    const listRepositories = jest.fn(async (_opts: unknown, page: number) => {
        if (input.listingError) throw input.listingError;
        return page === 1 ? Object.values(repositories) : [];
    });
    const double = {
        getRepository,
        getFileContent,
        getLatestCommit,
        getCommitShaForRef,
        getInstallationTokenForOwner: jest.fn(async () => 'installation-token'),
        listRepositories,
    };
    if (input.noListing) {
        delete (double as { listRepositories?: unknown }).listRepositories;
    }
    return double;
}

function catalog(): FacadeInput {
    return {
        repositories: {
            'ever-gauzy-template': repository('ever-gauzy-template'),
            'cal-template': repository('cal-template'),
            // Named like a Blueprint, but a website template: no topic, never read.
            'web-template': repository('web-template', { topics: ['ever-works-website'] }),
            // Not a template at all.
            gauzy: repository('gauzy'),
        },
        files: {
            [`ever-gauzy-template::${APP_BLUEPRINT_TEMPLATE_METADATA_PATH}::main`]:
                GAUZY_TEMPLATE_YML,
            [`cal-template::${APP_BLUEPRINT_TEMPLATE_METADATA_PATH}::main`]: CAL_TEMPLATE_YML,
            [`ever-gauzy-template::${APP_BLUEPRINT_SPEC_PATH}::*`]: blueprintYaml('ever-gauzy'),
            [`cal-template::${APP_BLUEPRINT_SPEC_PATH}::*`]: blueprintYaml('cal'),
        },
    };
}

describe('templateMetadataUpstreams (resolution-spec §2.1)', () => {
    it("reads the Gauzy Blueprint's upstream and its former name, lower-cased", () => {
        expect(templateMetadataUpstreams(GAUZY_TEMPLATE_YML)).toEqual({
            repo: 'ever-co/gauzy',
            aliases: ['ever-co/ever-gauzy'],
        });
    });

    it('declares nothing for another kind, a malformed repo or unreadable text (T1, T3)', () => {
        expect(
            templateMetadataUpstreams(GAUZY_TEMPLATE_YML.replace('kind: app', 'kind: website')),
        ).toBeNull();
        expect(templateMetadataUpstreams('kind: app\nsource:\n  repo: not a repo\n')).toBeNull();
        expect(templateMetadataUpstreams('kind: app\nsource: [unclosed\n')).toBeNull();
        expect(templateMetadataUpstreams('')).toBeNull();
    });

    it('keeps at most five well-formed aliases, never the repo itself', () => {
        const aliases = [
            'a/one',
            'b/two',
            'bad alias',
            'C/Three',
            'd/four',
            'e/five',
            'f/six',
            'x/repo',
        ];
        const text = `kind: app\nsource:\n  repo: X/Repo\n  aliases: [${aliases.join(', ')}]\n`;
        expect(templateMetadataUpstreams(text)).toEqual({
            repo: 'x/repo',
            aliases: ['a/one', 'b/two', 'c/three', 'd/four', 'e/five'],
        });
    });
});

describe('AppBlueprintResolverService — the template.yml scan', () => {
    it('resolves ever-co/gauzy to ever-gauzy through the source.repo its Blueprint declares', async () => {
        const double = facade(catalog());
        const resolver = new AppBlueprintResolverService(double as never);

        const answer = await resolver.resolve({ owner: 'ever-co', repo: 'gauzy' });

        expect(answer).toMatchObject({
            status: 'hit',
            source: 'probe',
            id: 'ever-gauzy',
            repo: 'ever-works/ever-gauzy-template',
        });
        // The two probe names came first and missed; then ONE validation read of the
        // repository the scan found.
        expect(double.getRepository.mock.calls.map((call) => call[1])).toEqual([
            'gauzy-template',
            'ever-co-gauzy-template',
            'ever-gauzy-template',
        ]);
        // Only the topic-tagged `*-template` repositories' metadata was read.
        const metadataReads = double.getFileContent.mock.calls
            .filter((call) => call[2] === APP_BLUEPRINT_TEMPLATE_METADATA_PATH)
            .map((call) => call[1]);
        expect(metadataReads).toEqual(['cal-template', 'ever-gauzy-template']);
    });

    it('resolves a former name through source.aliases and answers source "alias"', async () => {
        const double = facade(catalog());
        const resolver = new AppBlueprintResolverService(double as never);

        await expect(resolver.resolve({ owner: 'calcom', repo: 'cal.com' })).resolves.toMatchObject(
            {
                status: 'hit',
                source: 'alias',
                id: 'cal',
            },
        );
    });

    it("resolves Gauzy's former name ever-co/ever-gauzy too (by name, before any scan)", async () => {
        const double = facade(catalog());
        const resolver = new AppBlueprintResolverService(double as never);

        await expect(
            resolver.resolve({ owner: 'ever-co', repo: 'ever-gauzy' }),
        ).resolves.toMatchObject({ status: 'hit', id: 'ever-gauzy' });
        expect(double.listRepositories).not.toHaveBeenCalled();
    });

    it('builds the index once and serves later resolutions from it', async () => {
        const double = facade(catalog());
        const resolver = new AppBlueprintResolverService(double as never);

        await resolver.resolve({ owner: 'ever-co', repo: 'gauzy' });
        await resolver.resolve({ owner: 'CalCom', repo: 'Cal.com' });
        await resolver.resolve({ owner: 'someone', repo: 'unrelated' });

        expect(double.listRepositories).toHaveBeenCalledTimes(1);
        const metadataReads = double.getFileContent.mock.calls.filter(
            (call) => call[2] === APP_BLUEPRINT_TEMPLATE_METADATA_PATH,
        );
        expect(metadataReads).toHaveLength(2);
    });

    it('stays notListed for an upstream nothing declares', async () => {
        const resolver = new AppBlueprintResolverService(facade(catalog()) as never);
        await expect(resolver.resolve({ owner: 'someone', repo: 'unrelated' })).resolves.toEqual({
            status: 'none',
            reason: 'notListed',
        });
    });

    it('never offers a declaring repository that fails the Blueprint rules (no topic on read)', async () => {
        const input = catalog();
        input.repositories!['ever-gauzy-template'] = repository('ever-gauzy-template', {
            // Listed with the topic, but the repository read no longer carries it.
            topics: [APP_BLUEPRINT_TOPIC],
        });
        const double = facade(input);
        double.getRepository.mockImplementation(async (_o: string, name: string) =>
            name === 'ever-gauzy-template' ? repository(name, { topics: [] }) : null,
        );
        const resolver = new AppBlueprintResolverService(double as never);

        await expect(resolver.resolve({ owner: 'ever-co', repo: 'gauzy' })).resolves.toEqual({
            status: 'none',
            reason: 'notListed',
        });
    });

    it('ignores a listed repository outside ever-works, whatever it declares', async () => {
        const input = catalog();
        input.repositories!['ever-gauzy-template'] = repository('ever-gauzy-template', {
            fullName: 'attacker/ever-gauzy-template',
        });
        const double = facade(input);
        const resolver = new AppBlueprintResolverService(double as never);

        await resolver.resolve({ owner: 'ever-co', repo: 'gauzy' });
        const metadataReads = double.getFileContent.mock.calls
            .filter((call) => call[2] === APP_BLUEPRINT_TEMPLATE_METADATA_PATH)
            .map((call) => call[1]);
        expect(metadataReads).toEqual(['cal-template']);
    });

    it('answers lookupFailed when the listing fails, and does not retry inside the cooldown', async () => {
        const double = facade({ ...catalog(), listingError: new Error('rate limited') });
        const resolver = new AppBlueprintResolverService(double as never);

        await expect(resolver.resolve({ owner: 'ever-co', repo: 'gauzy' })).resolves.toEqual({
            status: 'none',
            reason: 'lookupFailed',
        });
        await resolver.resolve({ owner: 'other', repo: 'thing' });
        expect(double.listRepositories).toHaveBeenCalledTimes(1);
    });

    it('stops listing at the page cap', async () => {
        const double = facade(catalog());
        const full = Array.from({ length: 100 }, (_, index) => repository(`repo-${index}`));
        double.listRepositories.mockImplementation(async () => full);
        const resolver = new AppBlueprintResolverService(double as never);

        await resolver.resolve({ owner: 'ever-co', repo: 'gauzy' });
        expect(double.listRepositories).toHaveBeenCalledTimes(APP_BLUEPRINT_INDEX_MAX_PAGES);
    });

    it('keeps the probe-only answer for a facade without the organization listing', async () => {
        const double = facade({ ...catalog(), noListing: true });
        const resolver = new AppBlueprintResolverService(double as never);

        await expect(resolver.resolve({ owner: 'ever-co', repo: 'gauzy' })).resolves.toEqual({
            status: 'none',
            reason: 'notListed',
        });
    });
});

describe('AppBlueprintResolverService — the pinned read (catalog.md §1.3)', () => {
    function pinned(input: Partial<FacadeInput> = {}) {
        return facade({
            repositories: { 'ever-gauzy-template': repository('ever-gauzy-template') },
            files: {
                [`ever-gauzy-template::${APP_BLUEPRINT_SPEC_PATH}::${TAG_SHA}`]:
                    blueprintYaml('ever-gauzy'),
                [`ever-gauzy-template::${APP_BLUEPRINT_SPEC_PATH}::${HEAD_SHA}`]:
                    blueprintYaml('ever-gauzy'),
            },
            tags: { 'ever-gauzy-template::v0.1.0': TAG_SHA },
            heads: { 'ever-gauzy-template': HEAD_SHA },
            ...input,
        });
    }

    it('reads the version the member saw AT the commit its v<version> tag points to', async () => {
        const double = pinned();
        const read = await new AppBlueprintResolverService(double as never).readBlueprintDocument(
            'ever-gauzy',
            { version: '0.1.0' },
        );

        expect(read).toMatchObject({ ref: 'v0.1.0', sha: TAG_SHA, defaultBranch: 'main' });
        expect(read?.hit).toMatchObject({ id: 'ever-gauzy', version: '0.1.0' });
        // Read at the sha, never at the tag name or the branch.
        expect(double.getFileContent).toHaveBeenCalledTimes(1);
        expect(double.getFileContent.mock.calls[0][4]).toBe(TAG_SHA);
        expect(double.getLatestCommit).not.toHaveBeenCalled();
    });

    it('falls back to the default head, read at its sha, when the version is not tagged yet', async () => {
        const double = pinned({ tags: {} });
        const read = await new AppBlueprintResolverService(double as never).readBlueprintDocument(
            'ever-gauzy',
            { version: '0.1.0' },
        );
        expect(read).toMatchObject({ ref: HEAD_SHA, sha: HEAD_SHA });
        expect(double.getFileContent.mock.calls.map((call) => call[4])).toEqual([HEAD_SHA]);
    });

    it('refuses a version neither a tag nor the default head declares', async () => {
        const read = await new AppBlueprintResolverService(
            pinned({ tags: {} }) as never,
        ).readBlueprintDocument('ever-gauzy', { version: '0.2.0' });
        expect(read).toBeNull();
    });

    it('applies the default head pinned to its sha when no version was recorded', async () => {
        const read = await new AppBlueprintResolverService(pinned() as never).readBlueprintDocument(
            'ever-gauzy',
        );
        expect(read).toMatchObject({ sha: HEAD_SHA, ref: HEAD_SHA });
    });

    it('reports the tag commit on an upgrade read too (readBlueprintRelease)', async () => {
        const release = await new AppBlueprintResolverService(
            pinned() as never,
        ).readBlueprintRelease('ever-gauzy', { version: '0.1.0' });
        expect(release).toMatchObject({ ref: 'v0.1.0', sha: TAG_SHA });
    });
});
