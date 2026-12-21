import { ArgumentMetadata, ValidationPipe, ValidationPipeOptions } from '@nestjs/common';

const ACCEPTS_UNKNOWN_FIELDS = 'everworks:accepts-unknown-fields';

/**
 * Marks a request class whose callers send fields it does not declare, such as
 * OpenAI-compatible clients (`logprobs`, `seed`, `parallel_tool_calls`). The global
 * pipe strips those fields instead of answering 400. A route-level pipe cannot
 * do this: Nest runs the global pipe first, so its `forbidNonWhitelisted`
 * refuses the request before the route's own pipe is reached.
 */
export function AcceptsUnknownFields(): ClassDecorator {
    return (target) => {
        Reflect.defineMetadata(ACCEPTS_UNKNOWN_FIELDS, true, target);
    };
}

function acceptsUnknownFields(metatype: ArgumentMetadata['metatype']): boolean {
    if (!metatype) {
        return false;
    }

    return Reflect.getMetadata(ACCEPTS_UNKNOWN_FIELDS, metatype) === true;
}

/**
 * The pipe `main.ts` installs for every route. A request class marked with
 * `@AcceptsUnknownFields()` is validated with the same options minus
 * `forbidNonWhitelisted`.
 */
export class GlobalValidationPipe extends ValidationPipe {
    private readonly lenientPipe: ValidationPipe;

    constructor(options: ValidationPipeOptions) {
        super(options);
        this.lenientPipe = new ValidationPipe({ ...options, forbidNonWhitelisted: false });
    }

    override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
        if (acceptsUnknownFields(metadata.metatype)) {
            return this.lenientPipe.transform(value, metadata);
        }

        return super.transform(value, metadata);
    }
}
