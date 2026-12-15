import { BadRequestException } from '@nestjs/common';
import {
    CLASSIC_CHAT_POSITIONS,
    DIRECTORY_CHAT_CONNECTIONS,
    DIRECTORY_CHAT_POSITIONS,
    isDirectoryChatEndpoint,
    type DirectoryChatConfig,
    type DirectoryChatEditor,
} from '@ever-works/contracts';
import type { Work } from '../entities/work.entity';

type Scope = Pick<Work, 'id' | 'tenantId' | 'organizationId' | 'userId'>;
type Template = DirectoryChatEditor['template'];

/**
 * Deployments bind a public visitor route to a Work and its current owner scope.
 * Resolve again at save time. Never use a URL from a browser or a checkout as
 * authority for Work SI, and never forward platform credentials to a route.
 */
export function publicWorkSiEndpoint(work: Scope, raw = process.env.WORK_SI_PUBLIC_BINDINGS) {
    if (!raw || !work.id || !work.userId) return undefined;
    try {
        const bindings: unknown = JSON.parse(raw);
        if (!Array.isArray(bindings)) return undefined;
        const matches = bindings.filter(
            (binding) =>
                binding?.workId === work.id &&
                binding.userId === work.userId &&
                (binding.tenantId ?? null) === (work.tenantId ?? null) &&
                (binding.organizationId ?? null) === (work.organizationId ?? null),
        );
        if (matches.length === 1 && isDirectoryChatEndpoint(matches[0].endpoint)) {
            return matches[0].endpoint as string;
        }
    } catch {
        // A bad deployment setting must not expose other bindings or break website settings.
    }
    return undefined;
}

function positions(template: Template): readonly DirectoryChatConfig['position'][] {
    return template === 'classic'
        ? [...DIRECTORY_CHAT_POSITIONS, ...CLASSIC_CHAT_POSITIONS]
        : DIRECTORY_CHAT_POSITIONS;
}

function storedConnection(
    template: Template,
    workSiEndpoint: string | undefined,
    raw?: Record<string, unknown>,
): DirectoryChatConfig['connection'] {
    if (!raw && workSiEndpoint) return 'work-si';
    const saved = DIRECTORY_CHAT_CONNECTIONS.find((value) => value === raw?.connection);
    // A site may have changed templates since the previous save.
    if (saved && (saved !== 'template' || template === 'classic')) return saved;
    if (raw?.endpoint !== undefined) return 'custom';
    return template === 'classic' ? 'template' : 'custom';
}

export function readDirectoryChat(
    template: Template,
    workSiEndpoint: string | undefined,
    raw?: Record<string, unknown>,
): DirectoryChatEditor {
    const source = raw ?? {};
    const position =
        positions(template).find((value) => value === source.position) ?? 'floating-right';
    const endpoint = isDirectoryChatEndpoint(source.endpoint) ? source.endpoint : undefined;
    const connection = storedConnection(template, workSiEndpoint, raw);
    return {
        template,
        workSiEndpoint,
        needsReconnect: source.connection === 'work-si' && endpoint !== workSiEndpoint,
        config: {
            enabled: typeof source.enabled === 'boolean' ? source.enabled : undefined,
            position,
            connection,
            ...(connection === 'custom' && endpoint ? { endpoint } : {}),
        },
    };
}

function visitorEndpoint(
    template: Template,
    workSiEndpoint: string | undefined,
    input: DirectoryChatConfig,
) {
    const { enabled, connection } = input;
    if (
        input.endpoint !== undefined &&
        (connection !== 'custom' || !isDirectoryChatEndpoint(input.endpoint))
    ) {
        throw new BadRequestException('Use a public HTTPS URL or a path on this directory.');
    }
    const endpoint = connection === 'work-si' ? workSiEndpoint : input.endpoint;
    const available = connection === 'template' ? template === 'classic' : Boolean(endpoint);
    if (enabled && !available) {
        throw new BadRequestException('Choose an available visitor chat connection for this Work.');
    }
    return endpoint;
}

/** Whitelist exactly the four visitor-facing fields, independent of DTO validation. */
export function resolveDirectoryChat(
    template: Template | undefined,
    workSiEndpoint: string | undefined,
    input: DirectoryChatConfig,
): DirectoryChatConfig {
    if (
        !template ||
        typeof input?.enabled !== 'boolean' ||
        !positions(template).includes(input.position) ||
        !DIRECTORY_CHAT_CONNECTIONS.includes(input.connection)
    ) {
        throw new BadRequestException('Unsupported directory chat configuration.');
    }
    const { enabled, connection, position } = input;
    const endpoint = visitorEndpoint(template, workSiEndpoint, input);
    return { enabled, connection, position, ...(endpoint ? { endpoint } : {}) };
}

/** Preserve existing template-specific options. Clear obsolete destinations on a switch. */
export function mergeDirectoryChat(
    current: Record<string, unknown> | undefined,
    chat: DirectoryChatConfig,
) {
    const merged = { ...current, ...chat };
    if (!chat.endpoint) delete merged.endpoint;
    return merged;
}
