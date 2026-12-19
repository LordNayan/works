import { NotFoundException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { OrganizationMember, EverConnectLink } from '@ever-works/agent/entities';
import type { OrganizationMembershipService } from '../../organizations/organization-membership.service';
import type { EverConnectService } from '../ever-connect.service';
import type { CompanyIdentity } from './company-si.client';

const unavailable = () => new NotFoundException('Organization is not connected to Company SI.');

/** Use the same identity checks on an interactive request and a monitored share. */
export async function resolveCompanyIdentity(
    db: DataSource,
    membership: OrganizationMembershipService,
    connect: EverConnectService,
    organizationId: string,
    userId: string,
    admin: boolean,
): Promise<CompanyIdentity> {
    const org = admin
        ? await membership.ensureRoleAdmin(organizationId, userId)
        : await membership.ensureMember(organizationId, userId);
    if (!org.tenantId || (await connect.status()).status !== 'active') throw unavailable();
    const tenantId = org.tenantId;
    const [member, links] = await Promise.all([
        db.getRepository(OrganizationMember).findOneBy({ tenantId, organizationId, userId }),
        db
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
