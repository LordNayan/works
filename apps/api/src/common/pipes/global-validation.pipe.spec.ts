import { readFileSync } from 'fs';
import { join } from 'path';
import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { IsString } from 'class-validator';
import { OpenAiChatCompletionRequestDto } from '../../ai-conversation/dto/openai-compat.dto';
import { AcceptsUnknownFields, GlobalValidationPipe } from './global-validation.pipe';

class StrictBodyDto {
    @IsString()
    name: string;
}

@AcceptsUnknownFields()
class LenientBodyDto {
    @IsString()
    name: string;
}

function bodyOf(metatype: ArgumentMetadata['metatype']): ArgumentMetadata {
    return { type: 'body', metatype, data: '' };
}

const pipe = new GlobalValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
});

describe('GlobalValidationPipe', () => {
    it('refuses a field an ordinary request class does not declare', async () => {
        const body = { name: 'Site', extra: true };

        await expect(pipe.transform(body, bodyOf(StrictBodyDto))).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });

    it('strips the undeclared fields of a class marked @AcceptsUnknownFields()', async () => {
        const body = { name: 'Site', extra: true };

        const result = (await pipe.transform(body, bodyOf(LenientBodyDto))) as LenientBodyDto &
            Record<string, unknown>;

        expect(result).toBeInstanceOf(LenientBodyDto);
        expect(result.name).toBe('Site');
        expect(result.extra).toBeUndefined();
    });

    it('still validates the declared fields of a marked class', async () => {
        const body = { name: 42, extra: true };

        await expect(pipe.transform(body, bodyOf(LenientBodyDto))).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });
});

describe('chat completions request through the global pipe', () => {
    it('accepts the extra fields OpenAI-compatible clients send, and drops them', async () => {
        const body = {
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content: 'Hello' }],
            stream: true,
            stream_options: { include_usage: true },
            logprobs: false,
            seed: 7,
            parallel_tool_calls: true,
        };

        const result = (await pipe.transform(
            body,
            bodyOf(OpenAiChatCompletionRequestDto),
        )) as OpenAiChatCompletionRequestDto & Record<string, unknown>;

        expect(result).toBeInstanceOf(OpenAiChatCompletionRequestDto);
        expect(result.messages).toHaveLength(1);
        expect(result.stream).toBe(true);
        expect(result.stream_options).toEqual({ include_usage: true });
        expect(result.logprobs).toBeUndefined();
        expect(result.seed).toBeUndefined();
        expect(result.parallel_tool_calls).toBeUndefined();
    });

    it('still refuses a body provider, which belongs in the X-Provider-Override header', async () => {
        const body = { messages: [{ role: 'user', content: 'Hello' }], provider: 'openrouter' };

        await expect(
            pipe.transform(body, bodyOf(OpenAiChatCompletionRequestDto)),
        ).rejects.toMatchObject({
            response: {
                message: expect.arrayContaining([expect.stringContaining('X-Provider-Override')]),
            },
        });
    });

    it('refuses a null body provider too', async () => {
        const body = { messages: [{ role: 'user', content: 'Hello' }], provider: null };

        await expect(
            pipe.transform(body, bodyOf(OpenAiChatCompletionRequestDto)),
        ).rejects.toMatchObject({
            response: {
                message: expect.arrayContaining([expect.stringContaining('X-Provider-Override')]),
            },
        });
    });

    it('still validates the fields chat completions declares', async () => {
        const body = { messages: 'Hello', seed: 7 };

        await expect(
            pipe.transform(body, bodyOf(OpenAiChatCompletionRequestDto)),
        ).rejects.toBeInstanceOf(BadRequestException);
    });
});

describe('main.ts wiring', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'main.ts'), 'utf8');

    it('installs GlobalValidationPipe as the global pipe', () => {
        expect(source).toContain('new GlobalValidationPipe({');
        expect(source).not.toContain('new ValidationPipe(');
    });
});
