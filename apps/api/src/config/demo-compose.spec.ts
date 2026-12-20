import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const REPOSITORY_ROOT = join(__dirname, '..', '..', '..', '..');

describe('the demo Compose stack', () => {
    it('lets a new account sign in, since the stack sends no e-mail to confirm it', () => {
        const compose = parse(
            readFileSync(join(REPOSITORY_ROOT, 'docker-compose.demo.yml'), 'utf8'),
        );

        expect(compose.services['ever-works-api'].environment.REQUIRE_EMAIL_VERIFICATION).toBe(
            'false',
        );
    });
});
