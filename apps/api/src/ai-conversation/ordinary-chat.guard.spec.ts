import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { OpenAiCompatController } from './openai-compat.controller';
import { OpenAiCompatService } from './openai-compat.service';
import { OrdinaryChatGuard } from './ordinary-chat.guard';

it('rejects a top-level transport mark before whitelisting, regardless of provider or role', () => {
    const guard = new OrdinaryChatGuard();
    const context = (body: unknown) =>
        ({ switchToHttp: () => ({ getRequest: () => ({ body }) }) }) as never;
    const input = { messages: [{ role: 'user', content: 'ordinary' }], providerOverride: 'fleet' };
    expect(guard.canActivate(context(input))).toBe(true);
    expect(() =>
        guard.canActivate(context({ ...input, handling: 'urn:ever:conversation:display-only:v1' })),
    ).toThrow();
});

jest.mock('./openai-compat.service', () => ({
    OpenAiCompatService: class {},
    isDemoRefusal: () => false,
}));

it('checks the raw HTTP envelope before the compatibility pipe discards extra fields', async () => {
    const service = {
        handleCompletion: jest.fn().mockResolvedValue({ choices: [] }),
        handleStreamingCompletion: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
        controllers: [OpenAiCompatController],
        providers: [{ provide: OpenAiCompatService, useValue: service }],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.use((req: { user?: { userId: string } }, _res: unknown, next: () => void) => {
        req.user = { userId: 'example' };
        next();
    });
    try {
        await app.listen(0, '127.0.0.1');
        const url = (await app.getUrl()) + '/api/v1/chat/completions';
        const post = (body: object) =>
            fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-provider-override': 'fleet' },
                body: JSON.stringify({
                    model: 'fixture',
                    messages: [{ role: 'user', content: 'question' }],
                    ...body,
                }),
                signal: AbortSignal.timeout(3000),
            });
        for (const stream of [false, true]) {
            const denied = await post({
                stream,
                extra: {
                    handling: 'urn:ever:conversation:display-only:v1',
                    answer: 'private-marker',
                },
            });
            expect(denied.status).toBe(403);
            expect(await denied.text()).not.toContain('private-marker');
        }
        expect(service.handleCompletion).not.toHaveBeenCalled();
        expect(service.handleStreamingCompletion).not.toHaveBeenCalled();
        expect((await post({ stream: false, extra: 'unrelated' })).status).toBe(200);
        expect(service.handleCompletion).toHaveBeenCalledTimes(1);
    } finally {
        await app.close();
    }
});
