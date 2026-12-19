/**
 * Jest transform for the pinned copy of the shared app rules
 * (`packages/contracts/src/vendor/`, see the `transform` rule in `apps/api/jest.config.js`).
 *
 * Those files read their tables with default JSON imports (`import catalogue from './rules.json'`).
 * They need `esModuleInterop` once compiled to CommonJS: without it the import becomes
 * `require('./rules.json').default`, which is undefined. This app's tsconfig leaves interop off,
 * and switching it on for the whole app would break every `import * as request from 'supertest'`.
 *
 * It cannot be a second `ts-jest` rule with its own options: ts-jest keeps one compiler
 * configuration per Jest project and reuses it for every rule that names `ts-jest`, so the first
 * file transformed decides the options for all of them. This transform calls TypeScript directly,
 * file by file, as the package's own build does (tsup). No type checking: the package checks its
 * own sources.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const ts = require('typescript');

const COMPILER_OPTIONS = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
    sourceMap: true,
    inlineSources: true,
};

const OWN_SOURCE = fs.readFileSync(__filename, 'utf8');

module.exports = {
    process(sourceText, sourcePath) {
        const { outputText, sourceMapText } = ts.transpileModule(sourceText, {
            fileName: sourcePath,
            compilerOptions: COMPILER_OPTIONS,
        });
        return { code: outputText, map: sourceMapText };
    },

    getCacheKey(sourceText, sourcePath, options) {
        return crypto
            .createHash('sha256')
            .update(OWN_SOURCE)
            .update(ts.version)
            .update(sourcePath)
            .update(sourceText)
            .update(options.configString)
            .digest('hex');
    },
};
