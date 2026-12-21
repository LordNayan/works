// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * The API's ESLint gate, on the same shared base as apps/mcp, apps/directory-hub and
 * apps/internal-cli: @eslint/js recommended, typescript-eslint recommendedTypeChecked with
 * the project service, and Prettier.
 *
 * Rules that had a large backlog when the gate was switched on (develop at 1f480207) are
 * off or warnings below, each with its count. Counts are for production code; specs are in
 * brackets where they differ. Everything else is enforced.
 */

/** Specs, their helpers and fixtures, and the e2e suites under test/. */
const TEST_FILES = [
    '**/*.spec.ts',
    '**/*.e2e-spec.ts',
    '**/*.helper-spec.ts',
    '**/__tests__/**',
    '**/__fixtures__/**',
    'test/**',
];

export default tseslint.config(
    {
        // Only the API's own code is linted: src/ and test/. Everything else at this level
        // (dist/, this file, jest.config.js, typeorm.config.ts) stays out, also when CI
        // passes such a file by name.
        ignores: ['*', '!src/', '!test/'],
    },
    eslint.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    eslintPluginPrettierRecommended,
    {
        languageOptions: {
            globals: {
                ...globals.node,
                ...globals.jest,
            },
            sourceType: 'module',
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
    },
    {
        rules: {
            // As in the other apps and the old .eslintrc.js.
            '@typescript-eslint/no-explicit-any': 'off',
            // The API's existing style: a leading `_` marks a binding that is unused on purpose
            // (`down(_queryRunner)`, `_auth`), and `const { secret, ...rest } = row` drops fields.
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                    destructuredArrayIgnorePattern: '^_',
                    ignoreRestSiblings: true,
                },
            ],
            // A timer `let` that a cleanup closure reads before it is assigned cannot become a
            // `const` without moving the closure.
            'prefer-const': ['error', { ignoreReadBeforeAssign: true }],

            // Off: the API compiles with noImplicitAny and strictNullChecks off, so `any` flows
            // through correct code everywhere. 12,860 findings (member-access 5,082, argument
            // 2,967, assignment 2,888, call 1,383, return 540). Turn on with a strict tsconfig.
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-argument': 'off',
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            // Off: with strictNullChecks off every `x!` reads as unnecessary (2,644). Removing them
            // would undo the groundwork for turning strictNullChecks on.
            '@typescript-eslint/no-unnecessary-type-assertion': 'off',

            // Warnings: each finding needs its owner's judgement, and a mechanical fix could
            // change behaviour.
            '@typescript-eslint/no-base-to-string': 'warn', // 90: may print "[object Object]"
            '@typescript-eslint/no-unsafe-enum-comparison': 'warn', // 37
            '@typescript-eslint/require-await': 'warn', // 28: dropping `async` changes error flow
            '@typescript-eslint/no-misused-promises': 'warn', // 19 [7]
            'no-useless-assignment': 'warn', // 24 [1]: dead stores, mostly redundant initial values
            '@typescript-eslint/restrict-template-expressions': 'warn', // 5 [4]
            '@typescript-eslint/no-redundant-type-constituents': 'warn', // 4 [4]: `'a' | string`
            '@typescript-eslint/no-floating-promises': 'warn', // 6 [1]: as in the other apps
            'preserve-caught-error': 'warn', // 3 [2]: adding `cause` changes the thrown error
            '@typescript-eslint/unbound-method': 'warn', // 4
            '@typescript-eslint/prefer-promise-reject-errors': 'warn', // 2 [1]
            '@typescript-eslint/no-this-alias': 'warn', // 1
            'no-constant-binary-expression': 'warn', // 1: `new Date(x) || new Date()`, a latent bug
            '@typescript-eslint/no-unsafe-function-type': 'warn', // [5]
            'no-unassigned-vars': 'warn', // [4]
            'require-yield': 'warn', // [1]
            '@typescript-eslint/only-throw-error': 'warn', // [1]
        },
    },
    {
        files: TEST_FILES,
        rules: {
            // Jest idioms, not defects: `expect(service.method)` (unbound-method, 302),
            // `async () => value` mocks (require-await, 1,609), `require()` after `jest.mock`
            // (no-require-imports, 39) and mocks in template strings (no-base-to-string, 89).
            '@typescript-eslint/unbound-method': 'off',
            '@typescript-eslint/require-await': 'off',
            '@typescript-eslint/no-require-imports': 'off',
            '@typescript-eslint/no-base-to-string': 'off',
        },
    },
    {
        // Plain JavaScript (the Jest transforms) belongs to no tsconfig, so it gets the rules
        // that need no type information.
        files: ['**/*.js'],
        ...tseslint.configs.disableTypeChecked,
    },
);
