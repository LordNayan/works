import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import { runProgram } from '../run-program';

class ProcessExit extends Error {
    constructor(readonly code: number | string | null | undefined) {
        super(`process.exit(${code})`);
    }
}

interface TestProgram {
    program: Command;
    stdout: string[];
    stderr: string[];
    workAction: ReturnType<typeof vi.fn>;
}

function makeProgram(): TestProgram {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const workAction = vi.fn();
    const program = new Command('ever-works');
    program.configureOutput({
        writeOut: (text) => stdout.push(text),
        writeErr: (text) => stderr.push(text),
    });
    program.addCommand(new Command('work').action(workAction));
    return { program, stdout, stderr, workAction };
}

describe('runProgram', () => {
    beforeEach(() => {
        vi.spyOn(process, 'exit').mockImplementation((code) => {
            throw new ProcessExit(code);
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('shows the help on stdout and exits 0 when no command is given', () => {
        const { program, stdout, stderr } = makeProgram();

        expect(() => runProgram(program, ['node', 'ever-works'])).toThrow(new ProcessExit(0));
        expect(stdout.join('')).toContain('Usage: ever-works');
        expect(stderr).toEqual([]);
    });

    it('runs the command it is given', () => {
        const { program, workAction } = makeProgram();

        runProgram(program, ['node', 'ever-works', 'work']);

        expect(workAction).toHaveBeenCalledTimes(1);
    });
});
