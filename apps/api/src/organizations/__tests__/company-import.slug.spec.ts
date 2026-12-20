jest.mock('@ever-works/agent/database', () => ({}));
jest.mock('@ever-works/agent/entities', () => ({
    Organization: class {},
    OrganizationCompanyImport: class {},
}));
jest.mock('@ever-works/agent/services', () => ({}));
jest.mock('@ever-works/agent/facades', () => ({}));
jest.mock('@ever-works/agent/agents', () => ({ AgentScope: { TENANT: 'tenant' } }));
jest.mock('@ever-works/agent/skills', () => ({}));
jest.mock('@ever-works/agent/tasks-domain', () => ({}));
jest.mock('@ever-works/agent/teams', () => ({}));
jest.mock('../../scope/scope-context.service', () => ({ ScopeContextService: class {} }));
jest.mock('../organization.service', () => ({ OrganizationService: class {} }));
jest.mock('../org-template-catalog.service', () => ({
    ORGS_REPO_OWNER: 'ever-works',
    ORGS_REPO_NAME: 'orgs',
    OrgTemplateCatalogService: class {},
    fetchPublicRawFile: jest.fn(),
}));

import { CompanyImportService } from '../company-import.service';

/**
 * A company template's project becomes a draft Work whose repositories are made
 * later, from its slug: the slug the importer derives has to fit the 92
 * characters a new Work may have, whatever the project's folder is called.
 */
describe('CompanyImportService: the slug of a draft Work', () => {
    async function importProject(folder: string): Promise<string> {
        const files: Record<string, string> = {
            'COMPANY.md': '---\nname: Acme\n---\nA company.',
            [`projects/${folder}/PROJECT.md`]: '---\nname: Launch\n---\nLaunch it.',
        };
        const createDraftWork = jest.fn().mockResolvedValue({ id: 'w-1' });
        const service = new CompanyImportService(
            {
                getPackage: jest.fn().mockResolvedValue({
                    name: 'Acme',
                    path: 'acme',
                    files: Object.keys(files),
                }),
                resolveToken: jest.fn().mockResolvedValue('token'),
                ref: () => 'main',
            } as never,
            {
                getFileContent: jest.fn(async (_owner: string, _repo: string, path: string) => ({
                    content: files[path.replace(/^acme\//, '')],
                })),
            } as never,
            {
                createOrganization: jest.fn().mockResolvedValue({ id: 'o-1', tenantId: 't-1' }),
            } as never,
            { runWith: (_scope: unknown, work: () => unknown) => work() } as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            { createDraftWork } as never,
            { findById: jest.fn().mockResolvedValue({ id: 'u-1' }) } as never,
        );

        const report = await service.importCompany('u-1', { templateSlug: 'acme' });

        expect(report.created.works).toBe(1);
        return createDraftWork.mock.calls[0][1].slug;
    }

    it('keeps a short folder name whole', async () => {
        await expect(importProject('launch')).resolves.toMatch(/^launch-[a-z0-9]+$/);
    });

    it('shortens a long folder name and keeps the part that makes the slug unique', async () => {
        const slug = await importProject('p'.repeat(120));
        expect(slug).toHaveLength(92);
        expect(slug).toMatch(/^p+-[a-z0-9]{8,}$/);
    });
});
