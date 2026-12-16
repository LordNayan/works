import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    NotFoundException,
    Param,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator';
import { CurrentUser } from '../../auth/decorators/user.decorator';
import { SessionOnlyGuard } from '../../auth/guards/session-only.guard';
import { SiSessionGuard } from '../../auth/guards/si-session.guard';
import type { AuthenticatedUser } from '../../auth/types/auth.types';
import { OrganizationMembershipService } from '../../organizations/organization-membership.service';
import { OrganizationLinkAdminGuard } from '../links/organization-link-admin.guard';
import { FeedAccess } from './access';
import { FeedKeys } from './keys';

@Controller('api/ever-connect/organizations/:orgId/si/feed')
@UseGuards(SessionOnlyGuard, SiSessionGuard, OrganizationLinkAdminGuard)
export class FeedConnectionController {
    constructor(
        private readonly access: FeedAccess,
        private readonly keys: FeedKeys,
        private readonly membership: OrganizationMembershipService,
    ) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    async preview(@Param('orgId') org: string, @CurrentUser() user: AuthenticatedUser) {
        const { grant, text, binding } = await this.access.check(org, user.userId);
        return {
            text,
            binding,
            workId: grant.source.workId,
            itemSlug: grant.source.itemSlug,
            canPropose: grant.si_act_works.includes('act.ideas'),
            organizationId: org,
        };
    }

    @Post('connect')
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    connect(
        @Param('orgId') org: string,
        @CurrentUser() user: AuthenticatedUser,
        @Body() input: { binding: string },
    ) {
        return this.keys.issue(org, user.userId, input?.binding);
    }

    @Post('revoke')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    async revoke(@Param('orgId') org: string, @CurrentUser() user: AuthenticatedUser) {
        const organization = await this.membership.ensureRoleAdmin(org, user.userId);
        if (!organization.tenantId) throw new NotFoundException();
        return this.keys.revoke(org, organization.tenantId);
    }
}

@Controller('api/integrations/v1/ever-si')
export class FeedExchangeController {
    constructor(private readonly keys: FeedKeys) {}
    @Public()
    @Post('redeem')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    redeem(@Req() req: Request, @Body() input: unknown) {
        // Express recognizes a proxy's HTTPS indication only under the application's trust policy.
        if (!req.secure) throw new NotFoundException();
        return this.keys.redeem(input);
    }
}
