import type { Command } from 'commander';

/**
 * The check runs before `parse`: commander answers a bare `ever-works` itself, with the
 * help on stderr and exit code 1, because the root command has subcommands and no action.
 */
export function runProgram(program: Command, argv: string[]): void {
    const hasArguments = argv.slice(2).length > 0;
    if (!hasArguments) {
        program.outputHelp();
        process.exit(0);
    }

    program.parse(argv);
}
