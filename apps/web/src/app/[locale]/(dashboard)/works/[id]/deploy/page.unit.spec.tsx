import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { getWork, checkCapability } = vi.hoisted(() => ({
    getWork: vi.fn(),
    checkCapability: vi.fn(),
}));

vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('@/lib/api', () => ({
    workAPI: { get: getWork, getWebsiteTemplates: async () => ({ templates: [] }) },
    deployAPI: {
        checkDeploymentCapability: checkCapability,
        getProviders: async () => ({ providers: [{ id: 'vercel', name: 'Vercel' }] }),
        lookupExistingDeployment: async () => null,
        getTemplateRedeploy: async () => null,
    },
}));
vi.mock('@/lib/api/app-runtime', () => ({
    appRuntimeAPI: {
        getAppTarget: async () => ({ target: 'none' }),
        getAppStatus: async () => null,
    },
}));
vi.mock('@/components/works/detail/deploy/DeployForm', () => ({ DeployForm: () => 'form' }));
vi.mock('@/components/works/detail/deploy/DeployTokenAlert', () => ({
    DeployTokenAlert: () => 'token required',
}));
vi.mock('@/components/works/detail/deploy/DeployProviderSelector', () => ({
    DeployProviderSelector: () => 'providers',
}));
vi.mock('@/components/works/detail/deploy/SharedWorkNoTokenAlert', () => ({
    SharedWorkNoTokenAlert: () => 'the owner has no token',
}));
vi.mock('@/components/works/detail/deploy/DomainManagement', () => ({
    DomainManagement: () => null,
}));
vi.mock('@/components/works/detail/deploy/RuntimeEnvManagement', () => ({
    RuntimeEnvManagement: () => null,
}));
vi.mock('@/components/works/detail/deploy/SubdomainManagement', () => ({
    SubdomainManagement: () => null,
}));
vi.mock('@/components/works/detail/deploy/DeployProgressPanel', () => ({
    DeployProgressPanel: () => null,
}));
vi.mock('@/components/works/detail/deploy/app/AppDeployPage', () => ({
    AppDeployPage: () => 'app',
}));

import { AnonymousAccountContext } from '@/lib/anonymous/anonymous-account-context';
import DeployPage from './page';

const work = {
    id: 'w1',
    slug: 'garden-directory',
    name: 'Garden Directory',
    kind: 'directory',
    userRole: 'owner',
    deployProvider: 'vercel',
    website: 'https://gardens.example.com',
};

async function openAsTemporaryAccount() {
    const page = await DeployPage({ params: Promise.resolve({ id: 'w1' }) });
    return render(
        <AnonymousAccountContext value={{ expiresAt: null }}>{page}</AnonymousAccountContext>,
    );
}

describe('Deploy page of a temporary account', () => {
    beforeEach(() => {
        getWork.mockResolvedValue({ work });
        checkCapability.mockResolvedValue({ canDeploy: true });
    });
    afterEach(cleanup);

    it('says what publishing needs above the deploy form', async () => {
        const { container } = await openAsTemporaryAccount();
        expect(container).toHaveTextContent('form');
        expect(screen.getByTestId('account-required-publish')).toBeInTheDocument();
    });

    it('says it before the person sets up a provider token', async () => {
        checkCapability.mockResolvedValue({ canDeploy: false, isShared: false });
        const { container } = await openAsTemporaryAccount();
        expect(container).toHaveTextContent('token required');
        expect(screen.getByTestId('account-required-publish')).toBeInTheDocument();
    });

    it('says it before the person picks a provider', async () => {
        getWork.mockResolvedValue({ work: { ...work, deployProvider: null } });
        const { container } = await openAsTemporaryAccount();
        expect(container).toHaveTextContent('providers');
        expect(screen.getByTestId('account-required-publish')).toBeInTheDocument();
    });

    it('says it on the deploy page of an app', async () => {
        getWork.mockResolvedValue({ work: { ...work, kind: 'app' } });
        const { container } = await openAsTemporaryAccount();
        expect(container).toHaveTextContent('app');
        expect(screen.getByTestId('account-required-publish')).toBeInTheDocument();
    });
});
