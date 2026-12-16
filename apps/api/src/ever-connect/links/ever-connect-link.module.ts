import { Module, type Type } from '@nestjs/common';
import { UserResearchModule } from '@ever-works/agent/user-research';
import { IntegrationsApiFoundationModule } from '@ever-works/agent/integrations-api';
import { IntegrationOnlyGuard } from '../../integrations-api/v1/integration-only.guard';
import { IntegrationExceptionFilter } from '../../integrations-api/v1/integration-exception.filter';
import { SiSessionGuard } from '../../auth/guards/si-session.guard';
import { FeedAccess, FeedPermissions, SignedFeedPermissions } from '../si-feed/access';
import { FeedKeys } from '../si-feed/keys';
import { FeedConnectionController, FeedExchangeController } from '../si-feed/connection.controller';
import { SiFeedController } from '../si-feed/feed.controller';
import { DatabaseModule } from '@ever-works/agent/database';
import { WorkModule } from '@ever-works/agent/services';
import { SessionOnlyGuard } from '../../auth/guards/session-only.guard';
import { OrganizationsModule } from '../../organizations/organizations.module';
import { EverConnectModule } from '../ever-connect.module';
import { isLinkCodesEnabled } from '../ever-connect.switches';
import { EverConnectLinkController } from './ever-connect-link.controller';
import { CompanySiMonitor } from './company-si-monitor';
import { CompanySiController } from './company-si.controller';
import { EverConnectLinkService } from './ever-connect-link.service';
import { OrganizationLinkAdminGuard } from './organization-link-admin.guard';

const feedEnabled =
    process.env.EVER_WORKS_SI_FEED_ENABLED === 'true' &&
    process.env.EVER_COMPANY_SI_ENABLED === 'true' &&
    isLinkCodesEnabled(process.env);

/**
 * Linking an Organization to its Ever organization with a link code. A module
 * of its own because it needs the Organization guards, which the Ever Connect
 * core has no reason to load; imported only with
 * `EVER_CONNECT_LINK_CODES_ENABLED=true` on an installation with Ever Connect
 * on ({@link everConnectLinkModuleImports}).
 */
@Module({
    imports: [
        DatabaseModule,
        EverConnectModule,
        OrganizationsModule,
        ...(process.env.EVER_COMPANY_SI_ENABLED === 'true' ? [WorkModule] : []),
        ...(feedEnabled ? [UserResearchModule, IntegrationsApiFoundationModule] : []),
    ],
    controllers: [
        EverConnectLinkController,
        ...(process.env.EVER_COMPANY_SI_ENABLED === 'true' ? [CompanySiController] : []),
        ...(feedEnabled
            ? [FeedConnectionController, FeedExchangeController, SiFeedController]
            : []),
    ],
    providers: [
        SessionOnlyGuard,
        OrganizationLinkAdminGuard,
        EverConnectLinkService,
        ...(process.env.EVER_COMPANY_SI_ENABLED === 'true' &&
        process.env.EVER_COMPANY_SI_CATALOG_WITHDRAWALS_ENABLED === 'true'
            ? [CompanySiMonitor]
            : []),
        ...(feedEnabled
            ? [
                  FeedKeys,
                  FeedAccess,
                  SiSessionGuard,
                  IntegrationOnlyGuard,
                  IntegrationExceptionFilter,
                  { provide: FeedPermissions, useClass: SignedFeedPermissions },
              ]
            : []),
    ],
    exports: [EverConnectLinkService],
})
export class EverConnectLinkModule {}

/**
 * What `ApiModule` imports for this: the module when switched on; otherwise, by
 * default, NOTHING: every route answers 404 like any unknown address, and no
 * listener exists.
 */
export function everConnectLinkModuleImports(
    env: Readonly<Record<string, string | undefined>> = process.env,
): Type[] {
    return isLinkCodesEnabled(env) ? [EverConnectLinkModule] : [];
}
