import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * The Dashboard tab's Idle behavior tile names each value the API stores
 * (`propose`, `noop`, `observe`) and shows any other stored value as written.
 */

const { getAgent } = vi.hoisted(() => ({ getAgent: vi.fn() }));

vi.mock('next/navigation', () => ({
    notFound: () => {
        throw new Error('NEXT_NOT_FOUND');
    },
}));
vi.mock('next-intl/server', () => ({
    getTranslations: () => Promise.resolve((key: string) => `label:${key}`),
}));
vi.mock('@/lib/api/agents', () => ({
    agentsAPI: { get: getAgent, listAttachments: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/lib/fleet-flags', () => ({ isFleetEnabled: () => false }));
vi.mock('@/components/agents/AgentAttachmentsPanel', () => ({ AgentAttachmentsPanel: () => null }));
vi.mock('@/components/agents/AgentGuardrailsCard', () => ({ AgentGuardrailsCard: () => null }));
vi.mock('@/components/agents/AgentSessionsBlock', () => ({ AgentSessionsBlock: () => null }));
vi.mock('@/components/ui/show-datetime', () => ({ ShowDateTime: () => null }));
vi.mock('@/components/ai/conversations/ConversationEntryButtons', () => ({
    MessageAgentButton: () => null,
}));
vi.mock('@/components/markdown/CollapsibleMarkdown', () => ({ CollapsibleMarkdown: () => null }));
vi.mock('@/components/ui/button', () => ({ Button: () => null }));

import AgentDashboardPage from './page';

function agent(idleBehavior: string) {
    return {
        id: 'agent-1',
        name: 'Researcher',
        slug: 'researcher',
        title: null,
        capabilities: null,
        status: 'active',
        scope: 'tenant',
        modelId: null,
        avatarMode: 'initials',
        heartbeatCadence: null,
        idleBehavior,
        pauseAfterFailures: 3,
        errorCount: 0,
        lastRunAt: null,
        lastRunStatus: null,
        nextHeartbeatAt: null,
        guardrails: null,
    };
}

async function idleBehaviorTile(): Promise<HTMLElement> {
    render(await AgentDashboardPage({ params: Promise.resolve({ id: 'agent-1' }) }));
    const tile = screen.getByText('Idle behavior').parentElement?.parentElement;
    if (!tile) throw new Error('The Idle behavior tile is not rendered');
    return tile;
}

describe('Agent Dashboard tab — Idle behavior tile', () => {
    beforeEach(() => {
        getAgent.mockReset();
    });

    it.each(['propose', 'noop', 'observe'])('names the stored value %s', async (value) => {
        getAgent.mockResolvedValue(agent(value));

        expect(await idleBehaviorTile()).toHaveTextContent(`label:${value}`);
    });

    it('shows a stored value outside the enum as written', async () => {
        getAgent.mockResolvedValue(agent('sleep'));

        const tile = await idleBehaviorTile();

        expect(tile).toHaveTextContent('sleep');
        expect(tile).not.toHaveTextContent('label:');
    });
});
