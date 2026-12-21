import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { WorkInvitationRepository } from '../../database/repositories/work-invitation.repository';
import { WorkMemberRepository } from '../../database/repositories/work-member.repository';
import { WorkRepository } from '../../database/repositories/work.repository';
import { DomainEventPublisher } from '../../domain-events/domain-event-publisher.service';
import { DomainEventRecorder } from '../../domain-events/domain-event-recorder.service';
import {
    catalogDataValidator,
    createDomainEventsDataSource,
    ORG_A,
    resetDomainEventsTables,
    TENANT,
} from '../../domain-events/__tests__/domain-events.test-helpers';
import { DomainEvent } from '../../entities/domain-event.entity';
import { User } from '../../entities/user.entity';
import { Work } from '../../entities/work.entity';
import { WorkInvitation } from '../../entities/work-invitation.entity';
import { WorkMember } from '../../entities/work-member.entity';
import { INVITATION_ROLE_OWNER_CLAIM, WorkInvitationStatus } from '../../entities/types';
import type { WorkOwnershipService } from '../work-ownership.service';
import { WorkInvitationService } from '../work-invitation.service';

/**
 * Accepting an owner-claim invitation hands the Work to the claimant (work-members spec FR-3,
 * §5.1), on SQLite with the real repositories and the real domain-event publisher, so the
 * single transaction is the database's own: a refusal or a failure part-way leaves the
 * invitation pending, the owner unchanged and the roster as it was.
 */
describe('WorkInvitationService.acceptOwnerClaim', () => {
    let dataSource: DataSource;
    let members: WorkMemberRepository;
    let service: WorkInvitationService;
    const expectValid = catalogDataValidator();

    const ALICE = randomUUID();
    const BOB = randomUUID();
    const CAROL = randomUUID();
    const WORK = randomUUID();
    const INVITATION = randomUUID();
    const OTHER_TENANT = randomUUID();

    const events = () =>
        dataSource.getRepository(DomainEvent).find({ order: { outboxSeq: 'ASC' } });
    const storedWork = () => dataSource.getRepository(Work).findOneByOrFail({ id: WORK });
    const storedInvitation = () =>
        dataSource.getRepository(WorkInvitation).findOneByOrFail({ id: INVITATION });
    const roster = async () =>
        (await dataSource.getRepository(WorkMember).find({ where: { workId: WORK } }))
            .map((row) => ({
                userId: row.userId,
                role: row.role,
                tenantId: row.tenantId ?? null,
                organizationId: row.organizationId ?? null,
            }))
            .sort((a, b) => a.userId.localeCompare(b.userId));
    /**
     * The organization-scoped contract cannot describe a personal Work's snapshot (it has no
     * organization), so for one only the roster events are checked; the Organization case
     * below checks every event.
     */
    const expectValidRoster = (recorded: DomainEvent[]) => {
        for (const event of recorded) {
            if (event.type.startsWith('work.member.')) expectValid(event);
        }
    };
    /** The Work as the claim controller reads it: the entity, with its owner loaded. */
    const readWork = () => new WorkRepository(dataSource.getRepository(Work)).findById(WORK);
    const readInvitation = () => storedInvitation();

    function buildService(
        publisher: DomainEventPublisher | undefined,
        overrides: {
            members?: WorkMemberRepository;
        } = {},
    ): WorkInvitationService {
        return new WorkInvitationService(
            new WorkInvitationRepository(dataSource.getRepository(WorkInvitation)),
            {} as WorkOwnershipService,
            new WorkRepository(dataSource.getRepository(Work)),
            overrides.members ?? members,
            publisher,
        );
    }

    async function seed(work: Partial<Work> = {}): Promise<void> {
        await dataSource.getRepository(Work).insert({
            id: WORK,
            name: 'Awesome Go',
            slug: 'awesome-go',
            description: 'A directory',
            userId: ALICE,
            owner: 'ever-works-cloud',
            tenantId: TENANT,
            organizationId: null,
            ...work,
        } as unknown as Work);
        await dataSource.getRepository(WorkInvitation).insert({
            id: INVITATION,
            workId: WORK,
            role: INVITATION_ROLE_OWNER_CLAIM,
            tokenHash: 'a'.repeat(64),
            tokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            invitedById: ALICE,
            status: WorkInvitationStatus.PENDING,
            metadata: { expectedProviderUsername: 'bob-gh' },
        } as unknown as WorkInvitation);
    }

    beforeAll(async () => {
        dataSource = await createDomainEventsDataSource();
        members = new WorkMemberRepository(dataSource.getRepository(WorkMember));
        service = buildService(new DomainEventPublisher(new DomainEventRecorder(), dataSource));
    });

    beforeEach(async () => {
        await resetDomainEventsTables(dataSource);
        for (const table of ['works', 'work_members', 'work_invitations', 'users']) {
            await dataSource.query(`DELETE FROM "${table}"`);
        }
        for (const [id, name, tenantId] of [
            [ALICE, 'alice', TENANT],
            [BOB, 'bob', null],
            [CAROL, 'carol', TENANT],
        ] as const) {
            await dataSource.getRepository(User).insert({
                id,
                username: name,
                slug: `${name}-${id.slice(0, 6)}`,
                email: `${name}@example.com`,
                emailVerified: true,
                tenantId,
            } as unknown as User);
        }
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) await dataSource.destroy();
    });

    it('makes the claimant the owner, keeps the previous owner as a manager and consumes the invitation', async () => {
        await seed();

        const result = await service.acceptOwnerClaim({
            invitation: await readInvitation(),
            work: (await readWork())!,
            claimant: { id: BOB, tenantId: null },
        });

        expect(result).toEqual({ ownerChanged: true, previousOwnerId: ALICE });
        const work = await storedWork();
        expect(work.userId).toBe(BOB);
        // A personal Work moves into the claimant's personal workspace (Bob has no Tenant).
        expect(work.tenantId ?? null).toBeNull();
        expect(work.organizationId ?? null).toBeNull();
        // The recorded repository owner is kept as it was.
        expect(work.owner).toBe('ever-works-cloud');
        const invitation = await storedInvitation();
        expect(invitation.status).toBe(WorkInvitationStatus.ACCEPTED);
        expect(invitation.acceptedByUserId).toBe(BOB);
        expect(await roster()).toEqual([
            { userId: ALICE, role: 'manager', tenantId: null, organizationId: null },
        ]);

        const recorded = await events();
        expect(recorded.map((event) => [event.type, event.aggregateVersion])).toEqual([
            ['work.member.added', 2],
            ['work.updated', 3],
        ]);
        expect(recorded[0].data).toEqual({ workId: WORK, userId: ALICE, role: 'manager' });
        expect(recorded[1]).toMatchObject({
            changedFields: ['owner', 'members'],
            previous: { owner: { type: 'user', id: ALICE } },
        });
        expect(recorded[1].data).toMatchObject({
            owner: { type: 'user', id: BOB },
            members: [
                { userId: BOB, role: 'owner' },
                { userId: ALICE, role: 'manager' },
            ],
        });
        expectValidRoster(recorded);
    });

    it('removes the member row the claimant already had: the owner is never listed', async () => {
        await seed();
        await members.addMember(WORK, BOB, 'editor' as never, ALICE);
        await members.addMember(WORK, CAROL, 'viewer' as never, ALICE);

        await service.acceptOwnerClaim({
            invitation: await readInvitation(),
            work: (await readWork())!,
            claimant: { id: BOB, tenantId: null },
        });

        expect((await roster()).map(({ userId, role }) => ({ userId, role }))).toEqual(
            [
                { userId: ALICE, role: 'manager' },
                { userId: CAROL, role: 'viewer' },
            ].sort((a, b) => a.userId.localeCompare(b.userId)),
        );
        const recorded = await events();
        expect(recorded.map((event) => event.type)).toEqual([
            'work.member.removed',
            'work.member.added',
            'work.updated',
        ]);
        expect(recorded[0].data).toEqual({
            workId: WORK,
            userId: BOB,
            role: 'editor',
            deleted: true,
        });
        expectValidRoster(recorded);
    });

    it('refuses with invitation_state_changed and changes nothing when the owner changed after the Work was read', async () => {
        await seed();
        const invitation = await readInvitation();
        const work = (await readWork())!;
        // Someone else took the Work between the read and the hand-over.
        await dataSource.getRepository(Work).update({ id: WORK }, { userId: CAROL });

        await expect(
            service.acceptOwnerClaim({ invitation, work, claimant: { id: BOB, tenantId: null } }),
        ).rejects.toThrow(new BadRequestException('invitation_state_changed'));

        expect((await storedWork()).userId).toBe(CAROL);
        expect((await storedInvitation()).status).toBe(WorkInvitationStatus.PENDING);
        expect(await roster()).toEqual([]);
        expect(await events()).toEqual([]);
    });

    it('refuses an invitation issued by a former owner before anything changes', async () => {
        await seed({ userId: CAROL });

        await expect(
            service.acceptOwnerClaim({
                invitation: await readInvitation(),
                work: (await readWork())!,
                claimant: { id: BOB, tenantId: null },
            }),
        ).rejects.toThrow(new BadRequestException('invitation_state_changed'));

        expect((await storedWork()).userId).toBe(CAROL);
        expect((await storedInvitation()).status).toBe(WorkInvitationStatus.PENDING);
        expect(await roster()).toEqual([]);
    });

    it('a replay of the accepted invitation changes nothing', async () => {
        await seed();
        const invitation = await readInvitation();
        const work = (await readWork())!;
        await service.acceptOwnerClaim({ invitation, work, claimant: { id: BOB, tenantId: null } });
        const after = await events();

        await expect(
            service.acceptOwnerClaim({
                invitation,
                work,
                claimant: { id: CAROL, tenantId: TENANT },
            }),
        ).rejects.toThrow(new BadRequestException('invitation_state_changed'));

        expect((await storedWork()).userId).toBe(BOB);
        expect((await storedInvitation()).acceptedByUserId).toBe(BOB);
        expect((await roster()).map(({ userId }) => userId)).toEqual([ALICE]);
        expect(await events()).toEqual(after);
    });

    it('a failure part-way rolls the whole hand-over back', async () => {
        await seed();
        const failing = Object.create(members) as WorkMemberRepository;
        failing.addMember = async () => {
            throw new Error('disk full');
        };
        const service = buildService(
            new DomainEventPublisher(new DomainEventRecorder(), dataSource),
            { members: failing },
        );

        await expect(
            service.acceptOwnerClaim({
                invitation: await readInvitation(),
                work: (await readWork())!,
                claimant: { id: BOB, tenantId: null },
            }),
        ).rejects.toThrow('disk full');

        expect((await storedWork()).userId).toBe(ALICE);
        expect((await storedWork()).tenantId).toBe(TENANT);
        expect((await storedInvitation()).status).toBe(WorkInvitationStatus.PENDING);
        expect(await roster()).toEqual([]);
        expect(await events()).toEqual([]);
    });

    it('moves a personal Work into the claimant’s own Tenant', async () => {
        await seed();

        await service.acceptOwnerClaim({
            invitation: await readInvitation(),
            work: (await readWork())!,
            claimant: { id: BOB, tenantId: OTHER_TENANT },
        });

        const work = await storedWork();
        expect(work.tenantId).toBe(OTHER_TENANT);
        expect(work.organizationId ?? null).toBeNull();
        expect(await roster()).toEqual([
            { userId: ALICE, role: 'manager', tenantId: OTHER_TENANT, organizationId: null },
        ]);
    });

    it('keeps the repository owner a Work without one resolved to (the previous owner’s username)', async () => {
        await seed({ owner: null as never });

        await service.acceptOwnerClaim({
            invitation: await readInvitation(),
            work: (await readWork())!,
            claimant: { id: BOB, tenantId: null },
        });

        const work = (await readWork())!;
        expect(work.userId).toBe(BOB);
        expect(work.owner).toBe('alice');
        expect(work.getRepoOwner()).toBe('alice');
    });

    describe('an Organization’s Work', () => {
        it('goes to an account of the same Tenant and stays in its Organization', async () => {
            await seed({ organizationId: ORG_A });

            await service.acceptOwnerClaim({
                invitation: await readInvitation(),
                work: (await readWork())!,
                claimant: { id: CAROL, tenantId: TENANT },
            });

            const work = await storedWork();
            expect(work.userId).toBe(CAROL);
            expect(work.tenantId).toBe(TENANT);
            expect(work.organizationId).toBe(ORG_A);
            expect(await roster()).toEqual([
                { userId: ALICE, role: 'manager', tenantId: TENANT, organizationId: ORG_A },
            ]);
            for (const event of await events()) expectValid(event);
        });

        it.each([
            ['another Tenant', OTHER_TENANT],
            ['no Tenant', null],
        ])('is refused to a claimant of %s, before anything changes', async (_label, tenantId) => {
            await seed({ organizationId: ORG_A });

            await expect(
                service.acceptOwnerClaim({
                    invitation: await readInvitation(),
                    work: (await readWork())!,
                    claimant: { id: BOB, tenantId },
                }),
            ).rejects.toThrow(new ForbiddenException('owner_claim_outside_organization'));

            const work = await storedWork();
            expect(work.userId).toBe(ALICE);
            expect(work.organizationId).toBe(ORG_A);
            expect((await storedInvitation()).status).toBe(WorkInvitationStatus.PENDING);
            expect(await roster()).toEqual([]);
            expect(await events()).toEqual([]);
        });
    });

    it('a claimant who already owns the Work only consumes the invitation, as before', async () => {
        await seed();

        const result = await service.acceptOwnerClaim({
            invitation: await readInvitation(),
            work: (await readWork())!,
            claimant: { id: ALICE, tenantId: TENANT },
        });

        expect(result).toEqual({ ownerChanged: false, previousOwnerId: ALICE });
        const work = await storedWork();
        expect(work.userId).toBe(ALICE);
        expect(work.tenantId).toBe(TENANT);
        expect((await storedInvitation()).status).toBe(WorkInvitationStatus.ACCEPTED);
        expect(await roster()).toEqual([]);
        expect(await events()).toEqual([]);
    });

    it('works without a domain-event publisher (a graph without one)', async () => {
        await seed();

        await buildService(undefined).acceptOwnerClaim({
            invitation: await readInvitation(),
            work: (await readWork())!,
            claimant: { id: BOB, tenantId: null },
        });

        expect((await storedWork()).userId).toBe(BOB);
        expect((await roster()).map(({ userId, role }) => ({ userId, role }))).toEqual([
            { userId: ALICE, role: 'manager' },
        ]);
        expect(await events()).toEqual([]);
    });
});
