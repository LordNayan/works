import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'dotenv';

const REPOSITORY_ROOT = join(__dirname, '..', '..', '..', '..');

const TEMPLATES = ['apps/api/.env.example', '.env.compose', '.env.demo.compose'];

describe('the environment templates', () => {
    it.each(TEMPLATES)(
        '%s sets the stale generation timeout under the name the API reads',
        (template) => {
            const values = parse(readFileSync(join(REPOSITORY_ROOT, template)));

            expect(values.WORK_STALE_TIMEOUT_HOURS).toBeDefined();
            expect(values.DIRECTORY_STALE_TIMEOUT_HOURS).toBeUndefined();
        },
    );
});
