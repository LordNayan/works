import {
    Body,
    Controller,
    Get,
    Header,
    Headers,
    HttpCode,
    Param,
    Post,
    Put,
    Req,
    UseGuards,
    ForbiddenException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SiSessionGuard } from '../auth/guards/si-session.guard';
import { WorkSiService } from '@ever-works/agent/services';
import { AuthService, AuthSessionGuard, CurrentUser, Public } from '../auth';
import type { AuthenticatedUser } from '../auth/types/auth.types';
import {
    refuseMachinePrincipalAction,
    type MachinePrincipalRequest,
} from '../auth/machine-principal';

@Controller('api/works/:workId/si')
@UseGuards(AuthSessionGuard, SiSessionGuard)
export class WorkSiController {
    constructor(
        private readonly si: WorkSiService,
        private readonly auth: AuthService,
    ) {}

    private person(actor: AuthenticatedUser, request: MachinePrincipalRequest) {
        refuseMachinePrincipalAction(
            actor,
            request,
            'manage Work SI',
            'A member must authorize Work SI operations.',
        );
        if (actor.authMethod !== 'session')
            throw new ForbiddenException('A signed-in member must authorize Work SI.');
        return this.auth.getUser(actor.userId);
    }

    @Get()
    @Header('Cache-Control', 'no-store')
    async status(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
    ) {
        return this.si.status(id, await this.person(actor, req));
    }

    @Get('training')
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 15, ttl: 60000 } })
    async trainingView(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
    ) {
        return this.si.trainingView(id, await this.person(actor, req));
    }

    @Put('training')
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async trainingDecision(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.trainingDecision(id, await this.person(actor, req), input);
    }

    @Post('feedback')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 24, ttl: 60000 } })
    async submitFeedback(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.submitFeedback(id, await this.person(actor, req), input);
    }

    @Get('feedback')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 24, ttl: 60000 } })
    async pendingFeedback(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
    ) {
        return this.si.pendingFeedback(id, await this.person(actor, req));
    }

    @Put('feedback')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 24, ttl: 60000 } })
    async resolveFeedback(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.resolveFeedback(id, await this.person(actor, req), input);
    }

    @Get('preview')
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async preview(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
    ) {
        return this.si.preview(id, await this.person(actor, req));
    }

    @Put('release')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async activate(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.activate(id, await this.person(actor, req), input);
    }

    @Get('consultation')
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 24, ttl: 60000 } })
    async consultation(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
    ) {
        return this.si.consultation(id, await this.person(actor, req));
    }

    @Post('consultation')
    @Header('Cache-Control', 'no-store')
    @HttpCode(200)
    @Throttle({ long: { limit: 12, ttl: 60000 } })
    async memberQuestion(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.memberQuestion(id, await this.person(actor, req), input);
    }

    @Post('global-ask')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async consult(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.consult(id, await this.person(actor, req), input);
    }

    @Post('draft')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 10, ttl: 60000 } })
    async draft(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.draft(id, await this.person(actor, req), input);
    }

    @Post('draft/review')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 20, ttl: 60000 } })
    async review(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.review(id, await this.person(actor, req), input);
    }

    @Post('revoke')
    @HttpCode(200)
    async revoke(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.revoke(id, await this.person(actor, req), input);
    }

    @Post('ask')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 20, ttl: 60000 } })
    async ask(
        @Param('workId') id: string,
        @CurrentUser() actor: AuthenticatedUser,
        @Req() req: MachinePrincipalRequest,
        @Body() input: unknown,
    ) {
        return this.si.ask(id, await this.person(actor, req), input);
    }
}

@Controller('api/work-si')
export class WorkSiVisitorController {
    constructor(private readonly si: WorkSiService) {}

    @Public()
    @Get('manifest')
    @Header('Cache-Control', 'no-store')
    @Header('Vary', 'Origin')
    @Throttle({ long: { limit: 30, ttl: 60000 } })
    manifest(
        @Headers('origin') origin: string,
        @Headers('authorization') authorization: string,
        @Headers('cookie') cookie: string,
        @Headers('x-api-key') key?: string,
    ) {
        if (!origin || authorization || cookie || key)
            throw new ForbiddenException('Use anonymous directory discovery.');
        return this.si.manifest(origin);
    }

    @Public()
    @Post('training-material')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 30, ttl: 60000 } })
    material(
        @Headers('authorization') authorization: string,
        @Headers('origin') origin: string,
        @Headers('cookie') cookie: string,
        @Body() input: unknown,
        @Headers('x-api-key') key?: string,
    ) {
        if (origin || cookie || key) throw new ForbiddenException('Server requests only.');
        return this.si.trainingMaterial(authorization, input);
    }

    @Public()
    @Post('public-evidence')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 60, ttl: 60000 } })
    evidence(
        @Headers('authorization') authorization: string,
        @Headers('origin') origin: string,
        @Headers('cookie') cookie: string,
        @Body() input: unknown,
        @Headers('x-api-key') key?: string,
    ) {
        if (origin || cookie || key) throw new ForbiddenException('Server requests only.');
        return this.si.publicEvidence(authorization, input);
    }

    @Public()
    @Post('ask')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @Throttle({ long: { limit: 12, ttl: 60000 } })
    ask(
        @Headers('origin') origin: string,
        @Headers('authorization') authorization: string,
        @Headers('cookie') cookie: string,
        @Body() input: unknown,
        @Headers('x-api-key') key?: string,
    ) {
        if (!origin || authorization || cookie || key)
            throw new ForbiddenException('Use anonymous directory chat.');
        return this.si.visitor(origin, input);
    }
}
