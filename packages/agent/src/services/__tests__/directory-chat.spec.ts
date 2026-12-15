import { isDirectoryChatEndpoint, DIRECTORY_CHAT_POSITIONS } from '@ever-works/contracts';
import {
    mergeDirectoryChat,
    publicWorkSiEndpoint,
    readDirectoryChat,
    resolveDirectoryChat,
} from '../directory-chat';

const work = { id: 'w1', tenantId: 't1', organizationId: 'o1', userId: 'u1' };
const endpoint = 'https://visitor.example.com/api/work-si/ask';
const binding = { ...work, workId: work.id, endpoint };
const input = { enabled: true, connection: 'work-si', position: 'canvas' } as const;

describe('Directory visitor chat', () => {
    it('matches the complete scope and never takes a client supplied Work SI URL', () => {
        expect(publicWorkSiEndpoint(work, JSON.stringify([binding]))).toBe(endpoint);
        for (const key of ['tenantId', 'organizationId', 'userId', 'workId']) {
            expect(
                publicWorkSiEndpoint(work, JSON.stringify([{ ...binding, [key]: 'other' }])),
            ).toBeUndefined();
        }
        for (const raw of [
            'bad',
            '{}',
            '[]',
            JSON.stringify([binding, binding]),
            JSON.stringify([{ ...binding, endpoint: '//other' }]),
        ]) {
            expect(publicWorkSiEndpoint(work, raw)).toBeUndefined();
        }
        expect(() =>
            resolveDirectoryChat('classic', endpoint, { ...input, endpoint: '/other' }),
        ).toThrow();
        expect(() => resolveDirectoryChat('classic', undefined, input)).toThrow();
        expect(resolveDirectoryChat('minimal', undefined, { ...input, enabled: false })).toEqual({
            ...input,
            enabled: false,
        });
    });

    it.each(DIRECTORY_CHAT_POSITIONS)(
        'round trips %s through both directory templates',
        (position) => {
            for (const template of ['classic', 'minimal'] as const) {
                const chat = resolveDirectoryChat(template, endpoint, { ...input, position });
                expect(chat).toEqual({ ...input, position, endpoint });
                const read = readDirectoryChat(template, endpoint, {
                    ...chat,
                    model: 'private',
                    apiKey: 'secret',
                });
                expect(read.config).toEqual({ ...input, position });
                expect(read.needsReconnect).toBe(false);
                expect(readDirectoryChat(template, '/new', { ...chat }).needsReconnect).toBe(true);
            }
        },
    );

    it.each([
        '',
        '/',
        '//host/api',
        'https:///bad',
        'http://site',
        'javascript:alert(1)',
        '/api?token=key',
        '/api#fragment',
        '/api\\host',
        '/api test',
        'https://key@site/api',
        'https://@site/api',
        'https://u:p@site',
        '/a' + 'b'.repeat(2048),
        '/a' + String.fromCharCode(0),
        '/a' + String.fromCharCode(0x9f),
    ])('rejects unsafe custom endpoint %j', (url) => {
        expect(isDirectoryChatEndpoint(url)).toBe(false);
        expect(() =>
            resolveDirectoryChat('minimal', undefined, {
                ...input,
                connection: 'custom',
                endpoint: url,
            }),
        ).toThrow();
    });

    it('retains existing native layouts and does not invent an enabled state', () => {
        expect(
            readDirectoryChat('classic', undefined, { position: 'hero-takeover' }).config,
        ).toEqual({
            position: 'hero-takeover',
            connection: 'template',
        });
        expect(
            readDirectoryChat('minimal', undefined, { enabled: true, endpoint }).config.connection,
        ).toBe('custom');
        expect(() =>
            resolveDirectoryChat('minimal', endpoint, { ...input, position: 'sidebar' }),
        ).toThrow();
        expect(() =>
            resolveDirectoryChat('minimal', endpoint, { ...input, connection: 'template' }),
        ).toThrow();
        expect(() => resolveDirectoryChat(undefined, endpoint, input)).toThrow();
    });

    it('keeps template options but drops old endpoints and unrecognized editor keys', () => {
        const custom = resolveDirectoryChat('minimal', undefined, {
            ...input,
            connection: 'custom',
            endpoint: '/api/ask',
        });
        expect(custom.endpoint).toBe('/api/ask');
        const next = { ...input, connection: 'template' as const, privateKey: 'not public' };
        const merged = mergeDirectoryChat(
            { ...custom, showCategories: false },
            resolveDirectoryChat('classic', endpoint, next),
        );
        expect(merged).toEqual({ ...input, connection: 'template', showCategories: false });
    });
});
