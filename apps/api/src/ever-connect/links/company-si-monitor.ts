import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WorkSiService } from '@ever-works/agent/services';
import { OrganizationMembershipService } from '../../organizations/organization-membership.service';
import { EverConnectService } from '../ever-connect.service';
import { CompanySiClient, type CompanyIdentity } from './company-si.client';
import { resolveCompanyIdentity } from './company-si-identity';
import { CHECK_MS, CompanySiWatch } from './company-si-watch';

@Injectable()
export class CompanySiMonitor extends CompanySiWatch implements OnModuleInit, OnModuleDestroy {
    private timer?: ReturnType<typeof setInterval>;
    private active?: Promise<void>;

    constructor(
        db: DataSource,
        membership: OrganizationMembershipService,
        connect: EverConnectService,
        works: WorkSiService,
    ) {
        super(db, (lease) => {
            const identity: CompanyIdentity = JSON.parse(lease.subject);
            return new CompanySiClient(identity)
                .catalog(async (work, slug) => {
                    const { organizationId, tenantId } = identity;
                    const current = await resolveCompanyIdentity(
                        db,
                        membership,
                        connect,
                        organizationId,
                        lease.actor,
                        true,
                    );
                    if (JSON.stringify(current) !== lease.subject)
                        throw new Error('Access changed.');
                    return works.catalogItem(work, slug, organizationId, tenantId, lease.actor);
                })
                .monitored(lease);
        });
    }

    onModuleInit() {
        const tick = () => {
            if (!this.active) {
                this.active = this.sweep()
                    .then(({ pending, withdrawn }) => {
                        if (pending)
                            Logger.warn(
                                `Catalog withdrawals pending confirmation: ${pending}`,
                                CompanySiMonitor.name,
                            );
                        if (withdrawn)
                            Logger.log(
                                `Catalog withdrawals confirmed: ${withdrawn}`,
                                CompanySiMonitor.name,
                            );
                    })
                    .catch(() => {
                        Logger.warn('Catalog access check unavailable.', CompanySiMonitor.name);
                    })
                    .finally(() => {
                        this.active = undefined;
                    });
            }
        };
        this.timer = setInterval(tick, CHECK_MS);
        this.timer.unref();
        tick();
    }

    async onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
        await this.active;
    }
}
