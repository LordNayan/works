jest.mock('@ever-works/agent/database', () => ({
    serializeOnSingleConnection: (_manager: unknown, work: () => unknown) => work(),
}));
jest.mock('@ever-works/agent/entities', () => ({}));
jest.mock('@ever-works/agent/facades', () => ({}));
jest.mock('@ever-works/agent/missions', () => ({}));
jest.mock('@ever-works/agent/services', () => ({}));
jest.mock('@ever-works/agent/utils', () => ({ isUniqueConstraintError: () => false }));
jest.mock('../../../organizations/company-import.service', () => ({}));
jest.mock('../../../organizations/org-template-catalog.service', () => ({}));
jest.mock('../../../organizations/organization.service', () => ({}));
jest.mock('../../../scope/tenant-bootstrap.service', () => ({}));
jest.mock('../../../scope/scope-context.service', () => ({}));
jest.mock('../../ever-connect.service', () => ({}));
jest.mock('../ever-connect-provision-callback.service', () => ({}));
jest.mock('../ever-connect-provision.store', () => ({}));

import { UsernameAllocatorService } from '../../../users/services/username-allocator.service';
import { EverConnectProvisionService } from '../ever-connect-provision.service';

/**
 * The Company Work of a provisioned Organization gets its slug from the company's
 * name, which may be longer than the 92 characters a new Work's slug may have.
 */
describe('EverConnectProvisionService: the slug of the Company Work', () => {
    async function slugFor(name: string): Promise<string> {
        const enough = new Error('the slug is all this test needs');
        const createCompanyWork = jest.fn().mockRejectedValue(enough);
        const unused = {} as never;
        const service = new EverConnectProvisionService(
            {
                dataSource: {
                    transaction: (work: (manager: object) => unknown) => work({}),
                },
                assertClaim: jest.fn().mockResolvedValue(undefined),
            } as never,
            unused,
            unused,
            unused,
            unused,
            unused,
            unused,
            { createCompanyWork } as never,
            unused,
            unused,
            unused,
            unused,
            new UsernameAllocatorService(unused, unused),
            unused,
        );
        const core = service as unknown as {
            runCore(...args: object[]): Promise<unknown>;
        };
        const plan = { name, legalName: name, countryCode: null, slug: 'acme' };
        await expect(core.runCore({ id: 'r-1' }, {}, {}, {}, plan)).rejects.toBe(enough);
        return createCompanyWork.mock.calls[0][1].slug;
    }

    it('is the name and a suffix', async () => {
        await expect(slugFor('Acme Tools')).resolves.toMatch(/^acme-tools-[a-z0-9]+$/);
    });

    it('is shortened for a long name, its suffix kept whole', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        const suffix = (1_800_000_000_000).toString(36);
        const slug = await slugFor('x'.repeat(120));
        jest.restoreAllMocks();

        expect(slug).toHaveLength(92);
        expect(slug.endsWith(`x-${suffix}`)).toBe(true);
    });
});
