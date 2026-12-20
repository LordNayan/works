import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class CheckPromptTopicDto {
    @ApiProperty({ description: 'The prompt a person is about to update the Work with' })
    @IsString()
    @MaxLength(5000)
    prompt: string;
}

export class CheckPromptTopicResponseDto {
    @ApiProperty({
        description:
            'True only when the prompt is clearly about another subject than the Work. False whenever the check could not tell.',
    })
    offTopic: boolean;
}
