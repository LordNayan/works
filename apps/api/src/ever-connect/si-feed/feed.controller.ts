import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    Post,
    Query,
    Req,
    Res,
    UseFilters,
    UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { DataSource } from 'typeorm';
import { WorkProposalService } from '@ever-works/agent/user-research';
import { IntegrationIdempotencyService } from '@ever-works/agent/integrations-api';
import { CurrentUser } from '../../auth/decorators/user.decorator';
import { RequireScopes } from '../../auth/integration/integration.decorators';
import { IntegrationHttpException } from '../../auth/integration/integration-http.exception';
import { SiFeedOperation } from '../../auth/integration/si-feed-policy';
import type { AuthenticatedUser, IntegrationPrincipal } from '../../auth/types/auth.types';
import { IntegrationOnlyGuard } from '../../integrations-api/v1/integration-only.guard';
import { IntegrationExceptionFilter } from '../../integrations-api/v1/integration-exception.filter';
import {
    runIdempotent,
    type IdempotentRequest,
    type IdempotentResponse,
} from '../../integrations-api/v1/integration-idempotency';
import { principalOf, validationFailed } from '../../integrations-api/v1/integration-request';
import { PREVIEW_HEADER, previewProof, requirePreview } from './preview';
import { FeedKeys, isUniqueConflict } from './keys';
import { digest, refused, type CheckedFeed } from './access';

type RequestFields = { requestId: string; title: string; description: string };
const REQUESTS = 'ever_si_idea_requests';
const conflict = () => new IntegrationHttpException(409, 'conflict', 'Request already recorded.');

function fields(body: unknown): RequestFields {
    if (
        !body ||
        typeof body !== 'object' ||
        Object.keys(body).sort().join(',') !== 'description,requestId,title'
    ) {
        throw validationFailed(
            'body',
            'Expected only the reviewed request, title and description.',
        );
    }
    const { requestId, title, description } = body as RequestFields;
    const valid = (value: unknown, max: number) =>
        typeof value === 'string' &&
        value.trim() === value &&
        value.length > 0 &&
        value.length <= max &&
        // eslint-disable-next-line no-control-regex
        !/[\u0000-\u001f\u007f]/.test(value);
    if (
        typeof requestId !== 'string' ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId) ||
        !valid(title, 120) ||
        !valid(description, 2000)
    )
        throw validationFailed('body', 'Invalid reviewed request.');
    return { requestId, title, description };
}

function approved(feed: CheckedFeed, request: RequestFields) {
    const { grant: g } = feed;
    const hash = digest(
        JSON.stringify([
            'ever-works/si-idea/v1',
            g.organizationId,
            g.link,
            g.source.workId,
            g.source.itemSlug,
            g.source.release,
            g.memberId,
            request.requestId,
            request.title,
            request.description,
        ]),
    );
    if (
        !g.si_act_works.includes('act.ideas') ||
        g.idea?.requestId !== request.requestId ||
        g.idea.memberId !== g.memberId ||
        g.idea.digest !== hash
    )
        throw refused();
    return hash;
}

@Controller('api/integrations/v1/ever-si')
@UseGuards(IntegrationOnlyGuard)
@UseFilters(IntegrationExceptionFilter)
export class SiFeedController {
    constructor(
        private readonly keys: FeedKeys,
        private readonly ideas: WorkProposalService,
        private readonly idempotency: IntegrationIdempotencyService,
        private readonly db: DataSource,
    ) {}

    @Get('catalog')
    @SiFeedOperation('catalog')
    @RequireScopes('works:read')
    @Header('Cache-Control', 'no-store')
    async catalog(@CurrentUser() user: AuthenticatedUser) {
        const { grant, text } = await this.keys.check(principalOf(user));
        const { workId, itemSlug, release } = grant.source;
        return { workId, itemSlug, release, text };
    }

    @Post('ideas')
    @SiFeedOperation('propose')
    @RequireScopes('ideas:write')
    @Header('Cache-Control', 'no-store')
    @HttpCode(200)
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async propose(
        @CurrentUser() user: AuthenticatedUser,
        @Body() body: unknown,
        @Query() query: Record<string, unknown>,
        @Req() req: IdempotentRequest,
        @Res({ passthrough: true }) res: IdempotentResponse,
    ) {
        const principal = principalOf(user);
        const request = fields(body);
        const state = await this.keys.check(principal);
        const requestHash = approved(state, request);
        if (Object.keys(query).length) {
            if (Object.keys(query).length !== 1 || query.dryRun !== 'true')
                throw validationFailed('dryRun', 'Expected true or no query.');
            res.setHeader(
                PREVIEW_HEADER,
                previewProof(principal.keyId, state.binding, requestHash),
            );
            return {
                title: request.title,
                description: request.description,
                source: 'external',
                status: 'pending',
                workId: state.grant.source.workId,
                warnings: [],
            };
        }
        // The approved disclosure is the one permitted operation, even across key rotation.
        if (req.headers?.['idempotency-key'] !== request.requestId)
            throw validationFailed('Idempotency-Key', 'Use the approved request ID.');
        const proof = req.headers?.[PREVIEW_HEADER];
        requirePreview(proof, principal.keyId, state.binding, requestHash);
        const reply = await this.keys.write(() =>
            runIdempotent(this.idempotency, principal, req, res, () =>
                this.submit(principal, request, proof),
            ),
        );
        approved(await this.keys.check(principal), request);
        return reply;
    }

    private async submit(principal: IntegrationPrincipal, request: RequestFields, proof: unknown) {
        const feed = await this.keys.check(principal);
        const { organizationId, tenantId, memberId } = feed.grant;
        const hash = approved(feed, request);
        requirePreview(proof, principal.keyId, feed.binding, hash);
        const id = digest(JSON.stringify([tenantId, organizationId, request.requestId]));
        const previous = await this.db
            .createQueryBuilder()
            .select('r.*')
            .from(REQUESTS, 'r')
            .where('r.id = :id', { id })
            .getRawOne<{ request_hash: string; binding: string; idea_id: string }>();
        if (previous) {
            if (previous.request_hash !== hash || previous.binding !== feed.binding)
                throw conflict();
            return {
                status: 200,
                body: { ideaId: previous.idea_id, requestId: request.requestId },
            };
        }
        try {
            const idea = await this.ideas.createExternal(
                {
                    userId: feed.owner,
                    tenantId,
                    organizationId,
                    title: request.title,
                    description: request.description,
                    integrationKeyId: principal.keyId,
                    visibility: 'organization',
                    createdBy: { type: 'user', id: feed.owner },
                },
                {
                    withinCreate: async (row, manager) => {
                        // A failed authorization check or competing claim aborts the Idea and its outbox transaction.
                        const fresh = await this.keys.check(principal);
                        if (fresh.binding !== feed.binding || approved(fresh, request) !== hash)
                            throw refused();
                        await manager
                            .createQueryBuilder()
                            .insert()
                            .into(REQUESTS)
                            .values({
                                id,
                                org: organizationId,
                                api_key_id: principal.keyId,
                                member_id: memberId,
                                idea_id: row.id,
                                request_id: request.requestId,
                                request_hash: hash,
                                binding: feed.binding,
                            })
                            .execute();
                        if (!fresh.valid()) throw refused();
                        requirePreview(proof, principal.keyId, fresh.binding, hash);
                    },
                },
            );
            return { status: 201, body: { ideaId: idea.id, requestId: request.requestId } };
        } catch (error) {
            if (isUniqueConflict(error)) throw conflict();
            throw error;
        }
    }
}
