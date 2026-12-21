import { createHash } from 'crypto';
import type { FleetNode } from '../../entities/fleet-node.entity';
import { FleetService } from '../fleet.service';

/**
 * Control 18 — `shell-commands` says what the machine owner allowed with
 * `ever-works-node policy` on that PC, so only the machine's own heartbeat
 * sets it: a pinned (hand-edited) tag set still follows the node on that one
 * tag, and a dashboard edit can neither add nor drop it.
 */

const NODE = '11111111-1111-4111-8111-111111111111';
const USER = 'user-1';
const SECRET = 'a'.repeat(43);
const sha256Hex = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

const node = (overrides: Partial<FleetNode> = {}): FleetNode =>
    ({
        id: NODE,
        userId: USER,
        organizationId: null,
        name: 'build-01',
        kind: 'node',
        status: 'online',
        enrollmentTokenHash: sha256Hex(SECRET),
        lastHeartbeatAt: new Date(),
        capabilities: ['git', 'git-push'],
        capabilitiesPinned: false,
        platform: 'linux/x64',
        version: '0.2.17',
        previousCredentialHash: null,
        previousCredentialExpiresAt: null,
        rotationRequestedAt: null,
        createdAt: new Date(),
        ...overrides,
    }) as FleetNode;

describe('FleetService — the machine-reported shell-commands tag (control 18)', () => {
    let repository: { findById: jest.Mock; update: jest.Mock };
    let audit: { recordNodeAction: jest.Mock };

    const withRow = (row: FleetNode) => repository.findById.mockResolvedValue(row);
    const build = () =>
        new FleetService(repository as never, undefined, undefined, undefined, audit as never);
    const patchOf = () => repository.update.mock.calls[0][1] as Partial<FleetNode>;

    beforeEach(() => {
        repository = {
            findById: jest.fn(async () => node()),
            update: jest.fn(async () => undefined),
        };
        audit = { recordNodeAction: jest.fn(async () => true) };
    });

    describe('heartbeat', () => {
        it('stores the reported tags on an unpinned node, as before', async () => {
            await build().heartbeat(NODE, SECRET, {
                capabilities: ['git', 'git-push', 'shell-commands'],
            });
            expect(patchOf().capabilities).toEqual(['git', 'git-push', 'shell-commands']);
        });

        it('adds the tag to a pinned set when the machine starts reporting it', async () => {
            withRow(node({ capabilitiesPinned: true, capabilities: ['docker', 'git-push'] }));
            await build().heartbeat(NODE, SECRET, {
                capabilities: ['git', 'git-push', 'gpu', 'shell-commands'],
            });
            expect(patchOf().capabilities).toEqual(['shell-commands', 'docker', 'git-push']);
        });

        it('drops the tag from a pinned set when the machine stops reporting it', async () => {
            withRow(
                node({
                    capabilitiesPinned: true,
                    capabilities: ['docker', 'shell-commands', 'git-push'],
                }),
            );
            await build().heartbeat(NODE, SECRET, { capabilities: ['git', 'git-push'] });
            expect(patchOf().capabilities).toEqual(['docker', 'git-push']);
        });

        it('leaves a pinned set untouched while the machine agrees with it', async () => {
            withRow(node({ capabilitiesPinned: true, capabilities: ['docker', 'git-push'] }));
            await build().heartbeat(NODE, SECRET, { capabilities: ['git', 'git-push', 'gpu'] });
            expect(patchOf()).not.toHaveProperty('capabilities');
        });

        it('leaves every tag alone on a beat that carries none (an older daemon)', async () => {
            withRow(node({ capabilitiesPinned: true, capabilities: ['shell-commands'] }));
            await build().heartbeat(NODE, SECRET, {});
            expect(patchOf()).not.toHaveProperty('capabilities');
        });
    });

    describe('setCapabilitiesForUser', () => {
        it('refuses to add the tag the machine did not report', async () => {
            const view = await build().setCapabilitiesForUser(USER, NODE, [
                'docker',
                'shell-commands',
            ]);
            expect(patchOf().capabilities).toEqual(['docker']);
            expect(view.capabilities).toEqual(['docker']);
            expect(patchOf().capabilitiesPinned).toBe(true);
        });

        it('keeps the tag the machine reported when the edit drops it', async () => {
            withRow(node({ capabilities: ['git', 'shell-commands'] }));
            await build().setCapabilitiesForUser(USER, NODE, ['docker']);
            expect(patchOf().capabilities).toEqual(['shell-commands', 'docker']);
        });

        it('writes every other tag exactly as edited', async () => {
            withRow(node({ capabilities: ['git', 'shell-commands'] }));
            await build().setCapabilitiesForUser(USER, NODE, ['shell-commands', 'gpu', 'docker']);
            expect(patchOf().capabilities).toEqual(['shell-commands', 'gpu', 'docker']);
        });
    });
});
