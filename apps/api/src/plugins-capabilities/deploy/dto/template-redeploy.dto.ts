import { ApiProperty } from '@nestjs/swagger';

/** `GET /api/deploy/works/:id/template-redeploy`. The setting itself is `websiteTemplateAutoRedeploy` on the Work. */
export class TemplateRedeployResponseDto {
    @ApiProperty({ enum: ['success'], example: 'success' })
    status!: 'success';

    @ApiProperty({
        description:
            "true when the Work's websiteTemplateAutoRedeploy setting can have an effect: its site is deployed by " +
            'the platform (its provider does not build it from the pushed template itself), this server applies ' +
            'automatic template updates, and it does not already redeploy every Work after them. Automatic ' +
            'template updates must also be on for the Work (websiteTemplateAutoUpdate).',
        example: true,
    })
    available!: boolean;
}
