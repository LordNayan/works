import { globSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import dataSource from '../../typeorm.config';

const API_ROOT = join(__dirname, '..', '..');

interface TypeormCliCompilerOptions {
    resolveJsonModule?: boolean;
    paths: Record<string, string[]>;
}

function typeormCliCompilerOptions(): TypeormCliCompilerOptions {
    const tsconfig = JSON.parse(readFileSync(join(API_ROOT, 'tsconfig.typeorm.json'), 'utf8'));
    return tsconfig.compilerOptions;
}

describe('the TypeORM command line (pnpm typeorm, migration:run, migration:generate)', () => {
    it('loads the contracts package from files Node can run, not from its type declarations', () => {
        const { paths } = typeormCliCompilerOptions();
        const targets = [...paths['@ever-works/contracts'], ...paths['@ever-works/contracts/*']];

        for (const target of targets) {
            expect(target).toMatch(/\.cjs$/);
        }
    });

    it('accepts the JSON files the agent package imports', () => {
        expect(typeormCliCompilerOptions().resolveJsonModule).toBe(true);
    });

    it('lists the migrations the API runs at start and none of their tests', () => {
        const patterns = dataSource.options.migrations as string[];
        const listed = patterns.flatMap((pattern) => globSync(pattern.replace(/\\/g, '/')));
        const migrationFiles = readdirSync(join(API_ROOT, 'src', 'migrations')).filter((name) =>
            name.endsWith('.ts'),
        );

        expect(listed.filter((file) => file.includes('__tests__'))).toEqual([]);
        expect(listed).toHaveLength(migrationFiles.length);
    });
});
