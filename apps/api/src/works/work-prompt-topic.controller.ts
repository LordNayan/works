import { Body, Controller, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { WorkPromptTopicService } from '@ever-works/agent/services';
import { AuthService, AuthSessionGuard, CurrentUser } from '../auth';
import type { AuthenticatedUser } from '../auth/types/auth.types';
import { CheckPromptTopicDto, CheckPromptTopicResponseDto } from './dto/check-prompt-topic.dto';

/** Asked by the web app before an update. The update routes never ask it themselves. */
@ApiTags('Works')
@ApiBearerAuth('JWT-auth')
@Controller('api')
@UseGuards(AuthSessionGuard)
export class WorkPromptTopicController {
    constructor(
        private readonly authService: AuthService,
        private readonly promptTopic: WorkPromptTopicService,
    ) {}

    @Post('works/:id/check-prompt-topic')
    @HttpCode(HttpStatus.OK)
    // One AI call per request: the same envelope as a generation.
    @Throttle({ long: { limit: 10, ttl: 60_000 } })
    @ApiOperation({
        summary: 'Check whether a prompt fits a Work',
        description:
            'Tells whether a new prompt is clearly about another subject than the Work. Advice only: nothing is started or refused.',
    })
    @ApiParam({ name: 'id', description: 'Work ID' })
    @ApiResponse({ status: 200, type: CheckPromptTopicResponseDto })
    async checkPromptTopic(
        @CurrentUser() auth: AuthenticatedUser,
        @Param('id') id: string,
        @Body() body: CheckPromptTopicDto,
    ): Promise<CheckPromptTopicResponseDto> {
        const user = await this.authService.getUser(auth.userId);
        const offTopic = await this.promptTopic.isOffTopic(id, body.prompt, user);
        return { offTopic };
    }
}
