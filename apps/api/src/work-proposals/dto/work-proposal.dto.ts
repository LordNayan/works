import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsEnum,
    IsInt,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { WorkProposalSource, WorkProposalStatus } from '@ever-works/agent/user-research';
import { IdeaFailureKind } from '@ever-works/agent/entities';
import { IDEA_BUILDABLE_WORK_KINDS } from '@ever-works/contracts';

export class ListWorkProposalsQueryDto {
    @ApiProperty({
        required: false,
        enum: ['mine', 'shared', 'organization'],
        description:
            "Record visibility tab (EW-P1-3): 'mine' (default) = own Ideas, unchanged; 'shared' = Ideas of others the caller reaches through a Team; 'organization' = every Idea of the active Organization the caller may read",
    })
    @IsOptional()
    @IsString()
    view?: string;

    @ApiProperty({
        required: false,
        isArray: true,
        enum: WorkProposalStatus,
        description: 'Filter by status (default: pending only)',
    })
    @IsOptional()
    // Express parses `?statuses=pending` as a string and `?statuses=a&statuses=b`
    // as an array. Normalize to array so @IsArray accepts both shapes.
    @Transform(({ value }) =>
        value === undefined || value === null ? value : Array.isArray(value) ? value : [value],
    )
    @IsArray()
    @IsEnum(WorkProposalStatus, { each: true })
    statuses?: WorkProposalStatus[];

    /**
     * Optional: scope the list to Ideas spawned by a specific Mission
     * (Phase 0 PR 0.1, Phase 1 PR A). When omitted, returns Ideas
     * across all Missions plus standalone Ideas (the existing
     * dashboard behavior). Phase 6 PR R uses this from the Mission
     * detail page; the Dashboard Ideas block and `/ideas` page leave
     * it unset.
     */
    @ApiProperty({
        required: false,
        description: 'Filter by missionId — Ideas spawned by this Mission only',
    })
    @IsOptional()
    @IsUUID()
    missionId?: string;

    @ApiProperty({
        required: false,
        maxLength: 500,
        description: 'Case-insensitive search across title and description.',
    })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    search?: string;

    @ApiProperty({
        required: false,
        minimum: 1,
        maximum: 101,
        description: 'Maximum rows to return.',
    })
    @IsOptional()
    @Transform(({ value }) => (value === undefined || value === null ? value : Number(value)))
    @IsInt()
    @Min(1)
    @Max(101)
    limit?: number;

    @ApiProperty({
        required: false,
        minimum: 0,
        description: 'Number of rows to skip.',
    })
    @IsOptional()
    @Transform(({ value }) => (value === undefined || value === null ? value : Number(value)))
    @IsInt()
    @Min(0)
    offset?: number;
}

export class AcceptWorkProposalDto {
    @ApiProperty({ description: 'The work that was created from this proposal.' })
    @IsUUID()
    workId: string;
}

/**
 * Phase 1 PR B — body for `POST /me/work-proposals` user-manual
 * create. Description is the only required field; title is auto-
 * derived if absent (placeholder until the AI titler ships in
 * PR I).
 */
export class CreateWorkProposalDto {
    @ApiProperty({
        description:
            'Free-text Idea description. The build pipeline uses this as the prompt to generate the Work.',
        minLength: 10,
        maxLength: 5000,
    })
    @IsString()
    @MinLength(10)
    @MaxLength(5000)
    description: string;

    @ApiProperty({
        required: false,
        description:
            'Optional short title. When omitted, the service derives one from the description (placeholder for the AI-generated title from the shared titler in Phase 3 PR I).',
        maxLength: 120,
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    title?: string;

    @ApiProperty({
        required: false,
        description:
            'When set, building this Idea RE-RUNS generation on this existing Work ' +
            '(with the description + extraPrompt as the instruction) instead of ' +
            'creating a new Work. Ownership is enforced at build time.',
        format: 'uuid',
    })
    @IsOptional()
    @IsUUID()
    targetWorkId?: string;

    @ApiProperty({
        required: false,
        description:
            'Extra instruction appended to the description at build time — most ' +
            'useful with targetWorkId ("re-run this Work and ALSO do X").',
        maxLength: 5000,
    })
    @IsOptional()
    @IsString()
    @MaxLength(5000)
    extraPrompt?: string;
}

/**
 * What a build is asked for. Body of `POST :id/build`, `:id/retry`,
 * `:id/rebuild` and `PUT :id/build-choices`. Every field is optional: one left
 * out keeps what the Idea already recorded, `null` (or an empty list) clears it.
 */
export class IdeaBuildChoicesDto {
    @ApiProperty({
        required: false,
        nullable: true,
        enum: IDEA_BUILDABLE_WORK_KINDS,
        description:
            'Type of the Work to create. Ignored when targetWorkId is set. ' +
            '`null` = no type chosen.',
    })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    kind?: string | null;

    @ApiProperty({
        required: false,
        nullable: true,
        type: [String],
        description:
            'Plugins to turn on for the Work before its content is generated. ' +
            'A plugin that still needs a key or an account is refused.',
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(50)
    @IsString({ each: true })
    @MaxLength(100, { each: true })
    pluginIds?: string[] | null;

    @ApiProperty({
        required: false,
        nullable: true,
        format: 'uuid',
        description:
            'Improve this existing Work instead of creating a new one. The caller ' +
            'must be allowed to edit it. `null` = create a new Work.',
    })
    @IsOptional()
    @IsUUID()
    targetWorkId?: string | null;
}

/** Body of `POST :id/improve`. */
export class ImproveWorkDto {
    @ApiProperty({
        format: 'uuid',
        description: 'The Work to improve. The caller must be allowed to edit it.',
    })
    @IsUUID()
    targetWorkId: string;

    @ApiProperty({
        required: false,
        nullable: true,
        type: [String],
        description: 'Plugins to turn on for the Work first. Left out, the recorded ones are used.',
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(50)
    @IsString({ each: true })
    @MaxLength(100, { each: true })
    pluginIds?: string[] | null;
}

export class AddWorkProposalAttachmentDto {
    @ApiProperty({
        description: 'Upload id returned by POST /api/uploads/file.',
        pattern: '^[0-9a-fA-F]{64}$',
    })
    @IsString()
    @Matches(/^[0-9a-f]{64}$/i)
    uploadId: string;
}

// `BuildWorkProposalResponseDto` is declared AFTER
// `WorkProposalResponseDto` further down — it references that class
// in a decorator, and JS class declarations are not hoisted (unlike
// function declarations), so referencing the class before its
// declaration line throws ReferenceError at module-init time.

export class UpdateWorkProposalPreferencesDto {
    @ApiProperty({
        description: 'When true, the user opts out of background research.',
        required: false,
    })
    @IsOptional()
    @IsBoolean()
    optOut?: boolean;

    @ApiProperty({
        description:
            'When true, the user receives proposal notification emails. Alias of !optOut for back-compat with the web client.',
        required: false,
    })
    @IsOptional()
    @IsBoolean()
    emailNotifications?: boolean;
}

export class WorkProposalResponseDto {
    @ApiProperty()
    @IsUUID()
    id: string;

    @ApiProperty()
    @IsString()
    title: string;

    @ApiProperty()
    @IsString()
    description: string;

    @ApiProperty()
    @IsString()
    slugSuggestion: string;

    @ApiProperty({
        type: 'array',
        items: {
            type: 'object',
            properties: { name: { type: 'string' }, slug: { type: 'string' } },
        },
    })
    suggestedCategories: Array<{ name: string; slug: string }>;

    @ApiProperty({
        type: 'array',
        items: {
            type: 'object',
            properties: { name: { type: 'string' }, type: { type: 'string' } },
        },
    })
    suggestedFields: Array<{ name: string; type: string }>;

    @ApiProperty({
        type: 'array',
        items: {
            type: 'object',
            properties: { pluginId: { type: 'string' }, reason: { type: 'string' } },
        },
    })
    recommendedPlugins: Array<{ pluginId: string; reason: string }>;

    @ApiProperty()
    @IsString()
    generatedPrompt: string;

    @ApiProperty()
    reasoning: string;

    @ApiProperty({ enum: WorkProposalSource })
    source: WorkProposalSource;

    @ApiProperty({ enum: WorkProposalStatus })
    status: WorkProposalStatus;

    @ApiProperty({ required: false, nullable: true })
    acceptedWorkId?: string | null;

    /** Re-run target (Wave 0.3): building this Idea re-runs generation
     *  on this existing Work instead of creating a new one. */
    @ApiProperty({ required: false, nullable: true })
    targetWorkId?: string | null;

    /** Extra instruction appended to the description at build time. */
    @ApiProperty({ required: false, nullable: true })
    extraPrompt?: string | null;

    /** The Work type the AI suggests for this Idea, when it named one. */
    @ApiProperty({ required: false, nullable: true, enum: IDEA_BUILDABLE_WORK_KINDS })
    suggestedKind?: string | null;

    /** The Work type the last build was asked for. */
    @ApiProperty({ required: false, nullable: true, enum: IDEA_BUILDABLE_WORK_KINDS })
    buildKind?: string | null;

    /** The plugins the last build was asked to turn on. */
    @ApiProperty({ required: false, nullable: true, type: [String] })
    buildPluginIds?: string[] | null;

    /**
     * FK to the spawning Mission (Phase 0 PR 0.1). NULL for Ideas
     * not spawned by a Mission. Phase 6 PR R uses this on the
     * Mission detail page to group child Ideas.
     */
    @ApiProperty({ required: false, nullable: true })
    missionId?: string | null;

    /**
     * Human-readable failure reason (Phase 0 PR 0.8, spec §3.9).
     * Populated only when `status = FAILED`. Rendered inline on
     * the Idea Card in Phase 6 PR GG.
     */
    @ApiProperty({ required: false, nullable: true })
    failureMessage?: string | null;

    /**
     * Machine-readable failure classification (Phase 0 PR 0.8,
     * Decision A23). Populated only when `status = FAILED`. Drives
     * the auto-retry decision in the Goal-completion handler
     * (Phase 1 PR FF).
     */
    @ApiProperty({ required: false, nullable: true, enum: IdeaFailureKind })
    failureKind?: IdeaFailureKind | null;

    @ApiProperty()
    generatedAt: Date;
}

/**
 * Phase 1 PR B — response shape for `POST /me/work-proposals/:id/build`.
 * Returns both the Idea after the QUEUED transition AND a compact
 * view of the WorkBuildRequest the build pipeline just created (so
 * the UI can show "build queued, build-request id=…"). The `goal`
 * response KEY is kept as-is — it is the public OpenAPI/MCP wire
 * contract (Codex review on PR #1013).
 *
 * Declared AFTER `WorkProposalResponseDto` because it references that
 * class in a decorator — JS class declarations are not hoisted, so
 * declaring this earlier would throw ReferenceError at module init.
 */
export class BuildWorkProposalResponseDto {
    @ApiProperty({
        description: 'The Idea row after the QUEUED transition.',
        type: () => WorkProposalResponseDto,
    })
    proposal: WorkProposalResponseDto;

    @ApiProperty({
        description:
            'The WorkBuildRequest that the build pipeline just created (legacy `goal` key).',
    })
    goal: {
        id: string;
        instruction: string;
        status: string;
        dryRun: boolean;
        createdAt: Date;
    };
}

/** Response of `POST /me/work-proposals/:id/improve`. */
export class ImproveWorkResponseDto {
    @ApiProperty({ type: WorkProposalResponseDto })
    proposal: WorkProposalResponseDto;

    @ApiProperty({ description: 'The Work whose update has started.' })
    workId: string;
}

export class IdeaBuildPluginOptionDto {
    @ApiProperty()
    pluginId: string;

    @ApiProperty()
    name: string;

    @ApiProperty({ description: 'The settings page (Settings → Plugins) that holds it.' })
    category: string;

    @ApiProperty({ description: 'Why the AI recommends it for this Idea.' })
    reason: string;

    @ApiProperty({ description: 'On for every new Work already, whatever the build asks for.' })
    alwaysOn: boolean;

    @ApiProperty({
        nullable: true,
        enum: ['key', 'account'],
        description:
            'What is still missing before it can be used: a key, or a connected account. ' +
            '`null` = ready.',
    })
    setup: 'key' | 'account' | null;
}

export class IdeaBuildTargetOptionDto {
    @ApiProperty()
    id: string;

    @ApiProperty()
    name: string;

    @ApiProperty()
    slug: string;

    @ApiProperty()
    kind: string;
}

/** Response of `GET /me/work-proposals/:id/build-options`. */
export class IdeaBuildOptionsResponseDto {
    @ApiProperty({ isArray: true, enum: IDEA_BUILDABLE_WORK_KINDS })
    kinds: readonly string[];

    @ApiProperty({ nullable: true, enum: IDEA_BUILDABLE_WORK_KINDS })
    suggestedKind: string | null;

    @ApiProperty({ nullable: true, enum: IDEA_BUILDABLE_WORK_KINDS })
    buildKind: string | null;

    @ApiProperty({ nullable: true, type: [String] })
    buildPluginIds: string[] | null;

    @ApiProperty({ nullable: true })
    targetWorkId: string | null;

    @ApiProperty({ type: [IdeaBuildPluginOptionDto] })
    plugins: IdeaBuildPluginOptionDto[];

    @ApiProperty({
        type: [IdeaBuildTargetOptionDto],
        description: 'Works the caller may edit and this Idea can improve, newest change first.',
    })
    works: IdeaBuildTargetOptionDto[];

    @ApiProperty({ description: 'The caller has more Works than this list holds.' })
    hasMoreWorks: boolean;

    @ApiProperty({
        description:
            'Whether POST :id/build runs to the end on its own. When false, record the ' +
            'choices with PUT :id/build-choices and create the Work yourself.',
    })
    automaticBuilds: boolean;
}

export class RefreshResponseDto {
    @ApiProperty({ enum: ['queued', 'rate-limited', 'at-limit'] })
    status: 'queued' | 'rate-limited' | 'at-limit';

    @ApiProperty({ required: false })
    error?: string;
}
