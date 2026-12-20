/**
 * robots.txt lets every crawler in and lists the sitemap of each language the site is built in.
 *
 * Run: `pnpm --filter ever-works-docs test` (node's built-in runner, no dependencies).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = readFileSync(path.join(appDir, 'docusaurus.config.ts'), 'utf8');
const lines = readFileSync(path.join(appDir, 'static/robots.txt'), 'utf8').split(/\r?\n/);

/** The first capture of `pattern` in docusaurus.config.ts. */
function configValue(name, pattern) {
	const match = config.match(pattern);
	assert.ok(match, `docusaurus.config.ts sets ${name}`);
	return match[1];
}

describe('robots.txt', () => {
	it('lets every crawler read the whole site', () => {
		assert.deepEqual(lines.slice(0, 2), ['User-agent: *', 'Allow: /']);
		assert.equal(
			lines.some((line) => /^disallow:/i.test(line)),
			false
		);
	});

	it('lists the sitemap of every language that is built', () => {
		const siteUrl = configValue('url', /^\turl: '([^']+)'/m);
		const defaultLocale = configValue('defaultLocale', /defaultLocale: '([^']+)'/);
		const locales = configValue('the built locales', /DOCS_BUILD_LOCALES \|\| '([^']+)'/).split(',');
		const expected = locales.map((locale) => {
			const folder = locale === defaultLocale ? '' : `/${locale}`;
			return `Sitemap: ${siteUrl}${folder}/sitemap.xml`;
		});

		assert.deepEqual(
			lines.filter((line) => line.startsWith('Sitemap:')),
			expected
		);
	});
});
