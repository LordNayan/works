import { Injectable, NotFoundException } from '@nestjs/common';
import { canConfigureDirectoryChat } from '@ever-works/contracts';
import { WorkRepository } from '../database/repositories/work.repository';
import { WorkOwnershipService } from '../services/work-ownership.service';
import { DataGeneratorService } from '../generators/data-generator/data-generator.service';
import type { User } from '../entities/user.entity';
import type { Work } from '../entities/work.entity';
import { SiteRegistry } from './bindings';
import { HostedModelGateway } from './gateway';
import { WorkSiRuntime } from './runtime';
import { ReleaseStore } from './store';

@Injectable()
export class WorkSiService {
    private readonly registry = new SiteRegistry();
    private readonly runtime: WorkSiRuntime;

    constructor(
        private readonly works: WorkRepository,
        private readonly access: WorkOwnershipService,
        private readonly data: DataGeneratorService,
        store: ReleaseStore,
    ) {
        this.runtime = new WorkSiRuntime(
            this.registry,
            store,
            new HostedModelGateway(this.registry),
            async (id) => this.directory(await this.works.findByIdForAccess(id)),
        );
    }

    private directory(work: Work | null) {
        if (!work || !canConfigureDirectoryChat(work.kind, work.websiteTemplateId)) {
            throw new NotFoundException('Directory unavailable.');
        }
        return work;
    }

    configured(work: Work) {
        return Boolean(this.registry.resolve(work));
    }

    availableEndpoint(work: Work) {
        return this.runtime.availableEndpoint(work);
    }

    private async manager(workId: string, user: User) {
        return this.directory((await this.access.ensureCanManageMembers(workId, user.id)).work);
    }

    async status(workId: string, user: User) {
        return this.runtime.status(await this.manager(workId, user));
    }

    async preview(workId: string, user: User) {
        const work = await this.manager(workId, user);
        const binding = this.runtime.binding(work);
        const items = await this.data.getItems(work, user);
        const { sources, digest } = await this.runtime.preview(binding, items);
        return { sources, digest };
    }

    async activate(workId: string, user: User, input: unknown) {
        const work = await this.manager(workId, user);
        return this.runtime.activate(work, user.id, input, async () => {
            const items = await this.data.getItems(work, user);
            await this.manager(workId, user);
            return items;
        });
    }

    async revoke(workId: string, user: User, input: unknown) {
        return this.runtime.revoke(await this.manager(workId, user), input);
    }

    async ask(workId: string, user: User, input: unknown) {
        const work = this.directory((await this.access.ensureCanView(workId, user.id)).work);
        const answer = await this.runtime.ask(this.runtime.binding(work), input);
        await this.access.ensureCanView(workId, user.id);
        return answer;
    }

    async consult(workId: string, user: User, input: unknown) {
        const work = this.directory((await this.access.ensureCanView(workId, user.id)).work);
        const answer = await this.runtime.consult(this.runtime.binding(work), input);
        await this.access.ensureCanView(workId, user.id);
        return answer;
    }

    async draft(workId: string, user: User, input: unknown) {
        const work = this.directory((await this.access.ensureCanEdit(workId, user.id)).work);
        const binding = this.runtime.binding(work);
        const items = await this.data.getItems(work, user);
        await this.access.ensureCanEdit(workId, user.id);
        const result = await this.runtime.draft(binding, input, items);
        await this.access.ensureCanEdit(workId, user.id);
        return result;
    }

    async catalogItem(
        workId: string,
        slug: string,
        organizationId: string,
        tenantId: string,
        userId: string,
    ) {
        const work = this.directory(
            (await this.access.ensureCanManageMembers(workId, userId)).work,
        );
        if (work.organizationId !== organizationId || work.tenantId !== tenantId)
            throw new NotFoundException('Public item unavailable.');
        return this.runtime.catalogItem(work, slug);
    }

    publicEvidence(authorization: string, input: unknown) {
        return this.runtime.publicEvidence(authorization, input);
    }

    visitor(origin: string, input: unknown) {
        return this.runtime.visitor(origin, input);
    }
}
