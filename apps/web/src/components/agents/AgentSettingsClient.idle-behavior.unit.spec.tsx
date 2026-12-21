import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Agent } from '@/lib/api/agents';
import { localeNames, readLocaleBundle } from '@/lib/__tests__/locale-messages';

/**
 * The Runtime card's Idle behavior select must offer exactly the values the
 * API accepts: `UpdateAgentDto.idleBehavior` is `@IsEnum(AgentIdleBehavior)`,
 * so any other value makes the whole settings save answer 400. The enum is
 * read from its source because `apps/web` does not depend on `packages/agent`.
 */

const updateAgentAction = vi.fn();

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
    updateAgentAction: (...args: unknown[]) => updateAgentAction(...args),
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

import { AgentSettingsClient } from './AgentSettingsClient';

const REPO_ROOT = join(__dirname, '..', '..', '..', '..', '..');

/** The string values of `export enum AgentIdleBehavior { ... }`. */
function apiIdleBehaviors(): string[] {
    const source = readFileSync(
        join(REPO_ROOT, 'packages', 'agent', 'src', 'entities', 'agent.entity.ts'),
        'utf8',
    );
    const body = /export enum AgentIdleBehavior \{([^}]*)\}/.exec(source);
    if (!body) throw new Error('AgentIdleBehavior is not declared in agent.entity.ts');
    return [...body[1].matchAll(/=\s*'([^']+)'/g)].map((match) => match[1]);
}

function agent(idleBehavior: string): Agent {
    return {
        id: 'agent-1',
        userId: 'user-1',
        name: 'Researcher',
        slug: 'researcher',
        title: null,
        capabilities: null,
        status: 'active',
        scope: 'tenant',
        aiProviderId: null,
        modelId: null,
        environmentId: null,
        heartbeatCadence: null,
        idleBehavior,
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

/** The trigger of the select labelled "Idle behavior". */
function idleBehaviorTrigger(): HTMLElement {
    const field = screen.getByText('Idle behavior').closest('div');
    if (!field) throw new Error('The Idle behavior field is not rendered');
    return within(field).getByRole('button');
}

async function offeredValues(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
    await user.click(idleBehaviorTrigger());
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    const values = options.map((option) => option.getAttribute('data-value') ?? '');
    await user.keyboard('{Escape}');
    return values;
}

function lastUpdate(): Record<string, unknown> {
    const call = updateAgentAction.mock.calls.at(-1);
    if (!call) throw new Error('updateAgentAction was not called');
    return call[1] as Record<string, unknown>;
}

describe('AgentSettingsClient — Idle behavior', () => {
    beforeEach(() => {
        updateAgentAction.mockReset();
        updateAgentAction.mockImplementation((_id: string, input: Record<string, unknown>) =>
            Promise.resolve(agent(String(input.idleBehavior ?? 'propose'))),
        );
    });

    it('offers exactly the values the API accepts', async () => {
        const user = userEvent.setup();
        render(<AgentSettingsClient agent={agent('propose')} />);

        const offered = await offeredValues(user);

        expect([...offered].sort()).toEqual([...apiIdleBehaviors()].sort());
    });

    it('saves each offered value as it is', async () => {
        const user = userEvent.setup();
        render(<AgentSettingsClient agent={agent('propose')} />);
        const offered = await offeredValues(user);
        const accepted = apiIdleBehaviors();

        for (const value of offered) {
            await user.click(idleBehaviorTrigger());
            const listbox = screen.getByRole('listbox');
            const option = within(listbox)
                .getAllByRole('option')
                .find((candidate) => candidate.getAttribute('data-value') === value);
            if (!option) throw new Error(`Option ${value} is not rendered`);
            await user.click(option);
            await user.click(screen.getByRole('button', { name: /Save settings/ }));
            await waitFor(() => expect(updateAgentAction).toHaveBeenCalled());

            expect(accepted).toContain(lastUpdate().idleBehavior);
            expect(lastUpdate().idleBehavior).toBe(value);
            updateAgentAction.mockClear();
        }
    });

    it('keeps saving the other settings of an Agent whose stored value the API does not accept', async () => {
        const user = userEvent.setup();
        render(<AgentSettingsClient agent={agent('sleep')} />);

        expect(idleBehaviorTrigger()).toHaveTextContent('sleep');
        await user.click(screen.getByRole('button', { name: /Save settings/ }));
        await waitFor(() => expect(updateAgentAction).toHaveBeenCalled());

        expect(lastUpdate()).not.toHaveProperty('idleBehavior');
        expect(lastUpdate().name).toBe('Researcher');
    });

    it.each(localeNames())('labels every accepted value in %s', (locale) => {
        const english = idleBehaviorLabels('en');
        const labels = idleBehaviorLabels(locale);
        const isTranslation = locale !== 'en';

        for (const value of apiIdleBehaviors()) {
            expect(labels[value]?.trim()).toBeTruthy();
            if (isTranslation) {
                expect(labels[value]).not.toBe(english[value]);
            }
        }
    });
});

function idleBehaviorLabels(locale: string): Record<string, string | undefined> {
    const bundle = readLocaleBundle(locale) as {
        dashboard?: { agentsPage?: { settings?: { idleBehavior?: Record<string, string> } } };
    };
    return bundle.dashboard?.agentsPage?.settings?.idleBehavior ?? {};
}
