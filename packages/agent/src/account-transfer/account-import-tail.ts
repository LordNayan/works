import type { AccountExportPayload, ImportResult } from './types';
import type {
    AccountExportV2Tail,
    AgentsSkillsTasksImportOptions,
    ExportedAgent,
    ExportedSkill,
    ExportedTask,
} from './agents-skills-tasks-types';
import type { AgentsSkillsTasksImportSummary } from './agents-skills-tasks-import.service';

/**
 * What an account import replays when its caller chose nothing: every section the file
 * carries, and a row whose slug the account already uses is skipped, never overwritten or
 * renamed. Tasks have no conflict key: each imported Task is created with a fresh number.
 */
export const DEFAULT_TAIL_IMPORT_OPTIONS: AgentsSkillsTasksImportOptions = {
    importAgents: true,
    importSkills: true,
    importTasks: true,
    onConflictAgent: 'skip',
    onConflictSkill: 'skip',
    onConflictTask: 'skip',
};

function isTailRow(value: unknown): boolean {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    return !Array.isArray(value);
}

/** A tail section of an untrusted file: its object entries, or none when it is not a list. */
function tailRows<T>(section: unknown): T[] {
    if (!Array.isArray(section)) {
        return [];
    }
    return section.filter(isTailRow) as T[];
}

/**
 * The Agents, Skills and Tasks a file asks to restore. Only a version 2 file carries them;
 * a version 1 file, or a version 2 file whose sections are empty, gives `undefined`.
 */
export function readImportTail(
    payload: AccountExportPayload,
): Required<AccountExportV2Tail> | undefined {
    if (payload.version !== 2) {
        return undefined;
    }
    const agents = tailRows<ExportedAgent>(payload.data?.agents);
    const skills = tailRows<ExportedSkill>(payload.data?.skills);
    const tasks = tailRows<ExportedTask>(payload.data?.tasks);
    const rowCount = agents.length + skills.length + tasks.length;
    if (rowCount === 0) {
        return undefined;
    }
    return { agents, skills, tasks };
}

/** Copies what the replay did onto the import result; each row it could not import becomes a warning. */
export function recordTailSummary(
    result: ImportResult,
    summary: AgentsSkillsTasksImportSummary,
): void {
    result.agentsImported = summary.agents.imported;
    result.agentsSkipped = summary.agents.skipped;
    result.skillsImported = summary.skills.imported;
    result.skillsSkipped = summary.skills.skipped;
    result.tasksImported = summary.tasks.imported;
    result.tasksSkipped = summary.tasks.skipped;
    for (const error of summary.agents.errors) {
        result.warnings.push(`Agent ${error}`);
    }
    for (const error of summary.skills.errors) {
        result.warnings.push(`Skill ${error}`);
    }
    for (const error of summary.tasks.errors) {
        result.warnings.push(`Task ${error}`);
    }
}
