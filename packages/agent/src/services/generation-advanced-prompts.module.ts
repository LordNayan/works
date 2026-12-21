import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { GenerationAdvancedPromptsService } from './generation-advanced-prompts.service';

/**
 * Advanced prompts feature: a leaf module, so the pipeline can read a Work's
 * advanced prompts without importing `WorkModule`, which imports the
 * generators and through them the pipeline.
 */
@Module({
    imports: [DatabaseModule],
    providers: [GenerationAdvancedPromptsService],
    exports: [GenerationAdvancedPromptsService],
})
export class GenerationAdvancedPromptsModule {}
