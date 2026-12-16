import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    NotFoundException,
    Optional,
    Param,
    Post,
    Put,
    Res,
    UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { DataSource } from 'typeorm';
import type { Response } from 'express';
import { ScopeContextService } from '../../scope/scope-context.service';
import { WorkSiService } from '@ever-works/agent/services';
import { resolveCompanyIdentity } from './company-si-identity';
import { CompanySiMonitor } from './company-si-monitor';
import { CurrentUser } from '../../auth/decorators/user.decorator';
import { SessionOnlyGuard } from '../../auth/guards/session-only.guard';
import { SiSessionGuard } from '../../auth/guards/si-session.guard';
import type { AuthenticatedUser } from '../../auth/types/auth.types';
import { OrganizationOwnershipGuard } from '../../organizations/guards/organization-ownership.guard';
import { OrganizationMembershipService } from '../../organizations/organization-membership.service';
import { EverConnectService } from '../ever-connect.service';
import { OrganizationLinkAdminGuard } from './organization-link-admin.guard';
import { CompanySiClient, type CompanyIdentity } from './company-si.client';

const unavailable = () => new NotFoundException('Organization is not connected to Company SI.');

@Controller('api/ever-connect/organizations/:orgId/si')
@UseGuards(SessionOnlyGuard, SiSessionGuard, OrganizationOwnershipGuard)
export class CompanySiController {
    constructor(
        private readonly db: DataSource,
        private readonly membership: OrganizationMembershipService,
        private readonly connect: EverConnectService,
        private readonly works: WorkSiService,
        private readonly scope: ScopeContextService,
        @Optional() private readonly monitor?: CompanySiMonitor,
    ) {}

    private async identity(
        organizationId: string,
        userId: string,
        admin: boolean,
    ): Promise<CompanyIdentity> {
        return resolveCompanyIdentity(
            this.db,
            this.membership,
            this.connect,
            organizationId,
            userId,
            admin,
        );
    }

    private async session(id: string, user: AuthenticatedUser, admin = false) {
        const tab = this.scope.getScope();
        if (tab.organizationId && tab.organizationId !== id) throw unavailable();
        const identity = await this.identity(id, user.userId, admin);
        if (tab.tenantId && tab.tenantId !== identity.tenantId) throw unavailable();
        const recheck = async () => {
            const current = await this.identity(id, user.userId, admin);
            if (
                current.memberId !== identity.memberId ||
                current.link !== identity.link ||
                current.tenantId !== identity.tenantId ||
                current.everOrgId !== identity.everOrgId
            )
                throw unavailable();
        };
        return { client: new CompanySiClient(identity), recheck, identity };
    }

    @Get()
    @UseGuards(OrganizationLinkAdminGuard)
    @Header('Cache-Control', 'no-store')
    async view(@Param('orgId') id: string, @CurrentUser() user: AuthenticatedUser) {
        const { client, recheck } = await this.session(id, user, true);
        return client.configure(recheck);
    }

    @Put()
    @UseGuards(OrganizationLinkAdminGuard)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async configure(
        @Param('orgId') id: string,
        @CurrentUser() user: AuthenticatedUser,
        @Body() change: unknown,
    ) {
        const { client, recheck } = await this.session(id, user, true);
        return client.configure(recheck, change);
    }

    private async catalog(id: string, user: AuthenticatedUser) {
        const { client, recheck, identity } = await this.session(id, user, true);
        const feed = client.catalog((work, slug) =>
            this.works.catalogItem(work, slug, id, identity.tenantId, user.userId),
        );
        return { feed, recheck };
    }

    @Get('catalog/:action')
    @UseGuards(OrganizationLinkAdminGuard)
    @Header('Cache-Control', 'no-store')
    async preview(
        @Param('orgId') id: string,
        @Param('action') action: string,
        @CurrentUser() user: AuthenticatedUser,
    ) {
        if (!['share', 'withdraw'].includes(action)) throw unavailable();
        const { feed, recheck } = await this.catalog(id, user);
        const preview = await feed.preview(action === 'withdraw');
        await recheck();
        return preview;
    }

    @Post('catalog')
    @HttpCode(200)
    @UseGuards(OrganizationLinkAdminGuard)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async deliver(
        @Param('orgId') id: string,
        @CurrentUser() user: AuthenticatedUser,
        @Body() input: unknown,
    ) {
        const { feed, recheck } = await this.catalog(id, user);
        if (process.env.EVER_COMPANY_SI_CATALOG_WITHDRAWALS_ENABLED !== 'true')
            return feed.apply(input, recheck);
        if (!this.monitor) throw unavailable();
        return feed.apply(input, recheck, this.monitor.tracker(user.userId));
    }

    @Get('consultation')
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 20, ttl: 60000 } })
    async consultation(@Param('orgId') id: string, @CurrentUser() user: AuthenticatedUser) {
        const { recheck } = await this.session(id, user);
        await recheck();
        return { available: true };
    }

    @Post('check-reply')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 24, ttl: 60000 } })
    async checkReply(
        @Param('orgId') id: string,
        @CurrentUser() user: AuthenticatedUser,
        @Body() input: unknown,
    ) {
        const { client, recheck } = await this.session(id, user);
        return client.validateReply(input, recheck);
    }

    @Post('ask')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 12, ttl: 60000 } })
    async consult(
        @Param('orgId') id: string,
        @CurrentUser() user: AuthenticatedUser,
        @Body() input: unknown,
        @Res({ passthrough: true }) response: Response,
    ) {
        const disconnect = new AbortController();
        const close = () => disconnect.abort();
        response.once('close', close);
        try {
            if (response.destroyed) throw unavailable();
            const { client, recheck } = await this.session(id, user);
            return await client.consult(input, recheck, disconnect.signal);
        } finally {
            response.off('close', close);
        }
    }
}
