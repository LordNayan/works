import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import {
    ONBOARDING_ACCOUNT_UPSERT,
    ONBOARDING_GIT_PROVIDER,
    ONBOARDING_WORK_CREATOR,
    OnboardingRequestRepository,
    FetchWebhookHttpClient,
    StateMarkerService,
    WebhookDeliveryService,
    WebhookSubscriptionRepository,
    WEBHOOK_HTTP_CLIENT,
    WorksManifestService,
} from '@ever-works/agent/onboarding';
import { FacadesModule, GitFacadeService } from '@ever-works/agent/facades';
import { DatabaseModule } from '@ever-works/agent/database';
import { WorkModule } from '@ever-works/agent/services';
import { ActivityLogModule } from '@ever-works/agent/activity-log';
// A55 — the role-seeding service lives with the agent templates it
// activates; importing the agent-side module (Nest resolves it once for
// the whole app) is what gives this module the provider without
// duplicating the template catalog wiring here.
import { AgentsModule as AgentDomainAgentsModule } from '@ever-works/agent/agents';
import { OrganizationsModule } from '../organizations/organizations.module';
import { OrgInviteController } from './org-invite.controller';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { OnboardingTerminalService } from './onboarding-terminal.service';
import { OnboardingMarkerFileWriter } from './onboarding-marker-file.writer';
import { OnboardingTerminalListener } from './onboarding-terminal.listener';
import { OnboardingAccountAdapter } from './onboarding-account.adapter';
import { OnboardingWorkAdapter } from './onboarding-work.adapter';
import { WellKnownController } from './well-known.controller';
import { WorksSchemaController } from './works-schema.controller';
import { OnboardingStateController } from './onboarding-state.controller';
import { OnboardingStateService } from './onboarding-state.service';
import { OnboardingCatalogController } from './onboarding-catalog.controller';
import { OnboardingCatalogService } from './onboarding-catalog.service';
import { OnboardingTelemetryController } from './onboarding-telemetry.controller';
import { OnboardingSuggestionsController } from './onboarding-suggestions.controller';
import { OnboardingRosterController } from './onboarding-roster.controller';
import { ClaimController } from './claim.controller';
import { AuthModule } from '../auth';
import { UsersModule } from '../users/users.module';

@Module({
    imports: [
        FacadesModule,
        // `OnboardingAccountAdapter` reads the caller's verified GitHub emails. Bounded, since
        // `POST /api/onboarding` is public and waits on that call.
        HttpModule.register({ timeout: 10_000 }),
        DatabaseModule,
        WorkModule,
        // The claim's owner hand-over writes an activity row, as a member role change does.
        ActivityLogModule,
        AuthModule,
        UsersModule,
        AgentDomainAgentsModule,
        // The org-invite accept route reuses OrganizationInvitationFlowService,
        // which OrganizationsModule owns and exports.
        OrganizationsModule,
    ],
    controllers: [
        OnboardingController,
        WellKnownController,
        WorksSchemaController,
        ClaimController,
        OnboardingStateController,
        OnboardingCatalogController,
        OnboardingTelemetryController,
        OnboardingSuggestionsController,
        // AW-20 P1 — the setup wizard's "Your agents" step: propose a
        // roster, provision it in the background, acknowledge the
        // introduction. `AgentDomainAgentsModule` (already imported above)
        // supplies the AgentRepository it reads lane-holding agents
        // through; `DatabaseModule` supplies the checklist repository the
        // provisioning record lives on.
        OnboardingRosterController,
        // Public preview + authenticated accept for organization invitations.
        // Lives here rather than on the api/organizations/:orgId family, whose
        // guard requires the membership the invitee does not have yet.
        OrgInviteController,
    ],
    providers: [
        OnboardingService,
        OnboardingTerminalService,
        OnboardingTerminalListener,
        OnboardingAccountAdapter,
        OnboardingWorkAdapter,
        WorksManifestService,
        FetchWebhookHttpClient,
        WebhookDeliveryService,
        OnboardingRequestRepository,
        WebhookSubscriptionRepository,
        OnboardingStateService,
        OnboardingCatalogService,
        {
            provide: WEBHOOK_HTTP_CLIENT,
            useExisting: FetchWebhookHttpClient,
        },
        {
            provide: ONBOARDING_GIT_PROVIDER,
            useExisting: GitFacadeService,
        },
        {
            provide: ONBOARDING_ACCOUNT_UPSERT,
            useExisting: OnboardingAccountAdapter,
        },
        {
            provide: ONBOARDING_WORK_CREATOR,
            useExisting: OnboardingWorkAdapter,
        },
        // The state marker an onboarding ends with is committed to the repository the Work
        // was registered from.
        OnboardingMarkerFileWriter,
        {
            provide: StateMarkerService,
            useFactory: (writer: OnboardingMarkerFileWriter) => new StateMarkerService(writer),
            inject: [OnboardingMarkerFileWriter],
        },
    ],
    exports: [OnboardingService, OnboardingTerminalService, OnboardingStateService],
})
export class OnboardingModule {}
