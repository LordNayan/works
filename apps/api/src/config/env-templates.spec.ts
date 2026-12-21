import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'dotenv';
import { config } from '@ever-works/agent/config';

const REPOSITORY_ROOT = join(__dirname, '..', '..', '..', '..');

/** The committed templates a person copies to start Ever Works on an empty database. */
const TEMPLATES = ['apps/api/.env.example', '.env.compose', '.env.demo.compose'];

describe('the environment templates', () => {
    const savedEnvironment = process.env;

    afterEach(() => {
        process.env = savedEnvironment;
    });

    it.each(TEMPLATES)('%s lets the API create its tables on an empty database', (template) => {
        const content = readFileSync(join(REPOSITORY_ROOT, template));
        process.env = { ...parse(content), NODE_ENV: 'production' };

        // The migrations change tables that exist, so on their own they stop the API.
        expect(config.database.autoMigrate()).toBe(true);
    });
});
