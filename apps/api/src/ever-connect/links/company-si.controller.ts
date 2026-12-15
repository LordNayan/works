import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    NotFoundException,
    Param,
    Post,
    Put,
    UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { DataSource } from 'typeorm';
import { OrganizationMember, EverConnectLink } from '@ever-works/agent/entities';
import { CurrentUser } from '../../auth/decorators/user.decorator';
import { SessionOnlyGuard } from '../../auth/guards/session-only.guard';
import type { AuthenticatedUser } from '../../auth/types/auth.types';
import { OrganizationOwnershipGuard } from '../../organizations/guards/organization-ownership.guard';
import { OrganizationMembershipService } from '../../organizations/organization-membership.service';
import { EverConnectService } from '../ever-connect.service';
import { OrganizationLinkAdminGuard } from './organization-link-admin.guard';
import { CompanySiClient, type CompanyIdentity } from './company-si.client';

const unavailable = () => new NotFoundException('Organization is not connected to Company SI.');

@Controller('api/ever-connect/organizations/:orgId/si')
@UseGuards(SessionOnlyGuard, OrganizationOwnershipGuard)
export class CompanySiController {
    constructor(
        private readonly db: DataSource,
        private readonly membership: OrganizationMembershipService,
        private readonly connect: EverConnectService,
    ) {}

    private async identity(
        organizationId: string,
        userId: string,
        admin: boolean,
    ): Promise<CompanyIdentity> {
        const org = admin
            ? await this.membership.ensureRoleAdmin(organizationId, userId)
            : await this.membership.ensureMember(organizationId, userId);
        if (!org.tenantId || (await this.connect.status()).status !== 'active') throw unavailable();
        const tenantId = org.tenantId;
        const [member, links] = await Promise.all([
            this.db
                .getRepository(OrganizationMember)
                .findOneBy({ tenantId, organizationId, userId }),
            this.db
                .getRepository(EverConnectLink)
                .find({ where: { tenantId, organizationId, status: 'active' }, take: 2 }),
        ]);
        const link = links.length === 1 ? links[0] : undefined;
        if (!member?.id || !link?.platformLinkId || !link.everOrgId) throw unavailable();
        return {
            organizationId,
            tenantId,
            memberId: member.id,
            link: link.platformLinkId,
            everOrgId: link.everOrgId,
        };
    }

    private async session(id: string, user: AuthenticatedUser, admin = false) {
        const identity = await this.identity(id, user.userId, admin);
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
        return { client: new CompanySiClient(identity), recheck };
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

    @Post('ask')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 12, ttl: 60000 } })
    async consult(
        @Param('orgId') id: string,
        @CurrentUser() user: AuthenticatedUser,
        @Body() input: unknown,
    ) {
        const { client, recheck } = await this.session(id, user);
        return client.consult(input, recheck);
    }
}
