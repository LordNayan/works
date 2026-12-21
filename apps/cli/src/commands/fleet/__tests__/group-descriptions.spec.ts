import { describe, expect, it } from 'vitest';
import type { Command } from 'commander';
import { fleetCommand } from '../index';

/** The groups whose help line lists their subcommands. */
const GROUPS_LISTING_THEIR_SUBCOMMANDS = [
    'nodes',
    'session',
    'logs',
    'services',
    'processes',
    'ports',
    'operations',
];

function findGroup(name: string): Command {
    const group = fleetCommand.commands.find((command) => command.name() === name);
    if (!group) {
        throw new Error(`fleet ${name} is not registered`);
    }
    return group;
}

function wordsOf(text: string): string[] {
    return text.split(/[^a-z-]+/).filter(Boolean);
}

describe('fleet group help lines', () => {
    it.each(GROUPS_LISTING_THEIR_SUBCOMMANDS)('fleet %s names every subcommand it has', (name) => {
        const group = findGroup(name);
        const described = wordsOf(group.description());
        const subcommands = group.commands.map((command) => command.name());

        const missing = subcommands.filter((subcommand) => !described.includes(subcommand));

        expect(missing).toEqual([]);
    });
});
