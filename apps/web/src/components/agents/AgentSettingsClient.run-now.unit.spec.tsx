import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { Agent } from '@/lib/api/agents';

/**
 * The Identity header is where the Agent's actions live (Pause / Resume,
 * Archive, Delete): Run now sits there too, next to Resume, so the fix for
 * a paused Agent is one click away from the disabled button. The page's
 * other cards are stubbed: only the header is under test.
 */
vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('@/app/actions/agents', () => ({
    pauseAgentAction: vi.fn(),
    resumeAgentAction: vi.fn(),
    unarchiveAgentAction: vi.fn(),
    updateAgentAction: vi.fn(),
    runAgentNowAction: vi.fn(),
}));
vi.mock('@/app/actions/dashboard/teams', () => ({
    addTeamMemberAction: vi.fn(),
    removeTeamMemberAction: vi.fn(),
}));
vi.mock('@/components/record-visibility', () => ({ RecordVisibilityPanel: () => null }));
vi.mock('@/components/markdown/MarkdownField', () => ({
    MarkdownField: () => null,
    isOverMarkdownLimit: () => false,
}));
vi.mock('@/components/agents/AgentScorecardCard', () => ({ AgentScorecardCard: () => null }));
vi.mock('@/components/agents/ArchiveAgentDialog', () => ({ ArchiveAgentDialog: () => null }));
vi.mock('@/components/agents/DeleteAgentDialog', () => ({ DeleteAgentDialog: () => null }));
vi.mock('@/components/policy/MergePolicyCard', () => ({ MergePolicyCard: () => null }));
vi.mock('@/components/plugins/form/PluginModelSelect', () => ({ PluginModelSelect: () => null }));
vi.mock('@/components/anonymous/AccountRequiredNote', () => ({
    AccountRequiredNote: () => null,
}));
vi.mock('@/components/ui/searchable-select', () => ({ SearchableSelect: () => null }));
vi.mock('@/components/ui/select', () => ({ Select: () => null }));

import { AgentSettingsClient } from './AgentSettingsClient';

function agent(status: Agent['status']): Agent {
    return {
        id: 'agent-1',
        userId: 'user-1',
        name: 'Researcher',
        slug: 'researcher',
        title: null,
        capabilities: null,
        status,
        scope: 'tenant',
        aiProviderId: null,
        modelId: null,
        environmentId: null,
        heartbeatCadence: null,
        idleBehavior: 'propose',
        maxSkillContextTokens: 4000,
        pauseAfterFailures: 3,
        errorCount: 0,
        permissions: {
            canCreateAgents: false,
            canAssignTasks: false,
            canEditSkills: false,
            canEditAgentFiles: false,
            canSpend: false,
            canCommitToRepo: false,
            canOpenPullRequests: false,
            canCallExternalTools: false,
        },
        mergePolicy: null,
    } as unknown as Agent;
}

/** Queries scoped to the row that holds Run now: the Identity header's actions. */
function actionsRow() {
    const run = screen.getByTestId('agent-run-now');
    const row = run.closest('div');
    if (!row) throw new Error('Run now is not inside the actions row');
    return within(row);
}

describe('AgentSettingsClient — Run now', () => {
    it('offers Run now beside Pause for an active manual Agent', () => {
        render(<AgentSettingsClient agent={agent('active')} />);

        expect(screen.getByTestId('agent-run-now')).toBeEnabled();
        const row = actionsRow();
        expect(row.getByText('pause')).toBeInTheDocument();
        expect(row.getByTestId('agent-settings-archive')).toBeInTheDocument();
    });

    it('offers Run now beside Resume for an Agent in error', () => {
        render(<AgentSettingsClient agent={agent('error')} />);

        expect(screen.getByTestId('agent-run-now')).toBeEnabled();
        expect(actionsRow().getByText('resume')).toBeInTheDocument();
    });

    it.each([
        ['paused', 'runReasonPaused', 'resume'],
        ['draft', 'runReasonDraft', 'activate'],
    ] as const)(
        'disables Run now for a %s Agent, next to the action that lifts it',
        (status, reason, fix) => {
            render(<AgentSettingsClient agent={agent(status)} />);

            expect(screen.getByTestId('agent-run-now')).toBeDisabled();
            expect(screen.getByTestId('agent-run-now-reason')).toHaveTextContent(reason);
            expect(actionsRow().getByText(fix)).toBeInTheDocument();
        },
    );

    it('disables Run now while the Agent is running', () => {
        render(<AgentSettingsClient agent={agent('running')} />);

        expect(screen.getByTestId('agent-run-now')).toBeDisabled();
        expect(screen.getByTestId('agent-run-now-reason')).toHaveTextContent('runReasonRunning');
    });

    it('disables Run now for an archived Agent, next to Restore', () => {
        render(<AgentSettingsClient agent={agent('archived')} />);

        expect(screen.getByTestId('agent-run-now')).toBeDisabled();
        expect(screen.getByTestId('agent-run-now-reason')).toHaveTextContent('runReasonArchived');
        expect(actionsRow().getByTestId('agent-settings-restore')).toBeInTheDocument();
    });
});
