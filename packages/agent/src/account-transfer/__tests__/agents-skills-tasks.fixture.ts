import { ConflictException } from '@nestjs/common';
import { AgentsSkillsTasksImportService } from '../agents-skills-tasks-import.service';
import type { ExportedAgent, ExportedSkill, ExportedTask } from '../agents-skills-tasks-types';

export function agentRow(slug: string): ExportedAgent {
    return {
        __kind: 'agent',
        identity: { slug, name: slug, scope: 'tenant' },
    } as unknown as ExportedAgent;
}

export function skillRow(slug: string): ExportedSkill {
    return {
        __kind: 'skill',
        ownerType: 'tenant',
        ownerSourceId: null,
        slug,
        title: slug,
        description: 'd',
        frontmatter: {},
        instructionsMd: '# Steps',
        sourceCatalogSlug: null,
        sourceCatalogVersion: null,
        version: '1.0.0',
        bindings: [],
    };
}

export function taskRow(slug: string, title: string): ExportedTask {
    return {
        __kind: 'task',
        slug,
        title,
        description: null,
        priority: 'p3',
        labels: null,
        requireAllApprovers: false,
    } as unknown as ExportedTask;
}

/**
 * The real Agents, Skills and Tasks importer over entity services that remember what the
 * account holds. A taken Agent slug answers the way `AgentExportService.importOne` does in
 * each conflict mode, and a taken Skill slug the way `SkillsService.create` refuses it.
 */
export function makeTailImporter(existing: { agents?: string[]; skills?: string[] } = {}) {
    const agentSlugs = new Set(existing.agents ?? []);
    const skillSlugs = new Set(existing.skills ?? []);
    const overwritten: string[] = [];
    const agentExport = {
        importOne: jest.fn(
            async (_userId: string, envelope: ExportedAgent, options: { onConflict?: string }) => {
                const slug = envelope.identity.slug;
                if (!agentSlugs.has(slug)) {
                    agentSlugs.add(slug);
                    return { conflictResolution: 'none', finalSlug: slug };
                }
                if (options.onConflict === 'skip') {
                    throw new ConflictException(
                        `Agent with slug "${slug}" already exists in this scope (skip mode).`,
                    );
                }
                if (options.onConflict === 'overwrite') {
                    overwritten.push(slug);
                    return { conflictResolution: 'overwritten', finalSlug: slug };
                }
                agentSlugs.add(`${slug}-2`);
                return { conflictResolution: 'renamed', finalSlug: `${slug}-2` };
            },
        ),
    };
    const skillsService = {
        create: jest.fn(async (userId: string, input: { slug: string }) => {
            if (skillSlugs.has(input.slug)) {
                throw new ConflictException(
                    `A Skill with slug "${input.slug}" already exists at tenant:${userId}.`,
                );
            }
            skillSlugs.add(input.slug);
            return { id: `skill-${input.slug}` };
        }),
        update: jest.fn(),
    };
    const tasksService = {
        create: jest.fn(async (_userId: string, input: { title: string }) => ({
            id: `task-${input.title}`,
        })),
    };
    const importer = new AgentsSkillsTasksImportService(
        agentExport as never,
        skillsService as never,
        tasksService as never,
    );
    return { importer, agentExport, skillsService, tasksService, agentSlugs, overwritten };
}
