/**
 * The search file of docs.ever.works holds what a person using the product looks for. It is downloaded
 * whole on the first search, so the feature specs (`docs/specs`) and working notes (`docs/internal`) stay
 * out of it. Their pages are still built and linked.
 *
 * The routes go through the search plugin's own selection, so a renamed option or another matching rule in
 * a later version of the plugin fails here.
 *
 * Run: `pnpm --filter ever-works-docs test` (node's built-in runner).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const pluginEntry = require.resolve('@easyops-cn/docusaurus-search-local');
const { processDocInfos } = require(path.join(path.dirname(pluginEntry), 'utils/processDocInfos.js'));

function configuredIgnoreFiles() {
	const config = readFileSync(path.join(appDir, 'docusaurus.config.ts'), 'utf8');
	const option = config.match(/^\s*ignoreFiles: \[\/(.+)\/\]/m);
	assert.ok(option, 'docusaurus.config.ts sets ignoreFiles for the search plugin');
	return [new RegExp(option[1])];
}

function searchedRoutes(baseUrl, routes) {
	const [{ paths }] = processDocInfos(
		{ routesPaths: routes.map((route) => baseUrl + route), outDir: appDir, baseUrl, siteConfig: {} },
		{
			indexDocs: true,
			indexBlog: true,
			indexPages: false,
			docsRouteBasePath: [''],
			blogRouteBasePath: ['blog'],
			ignoreFiles: configuredIgnoreFiles()
		}
	);
	return paths.map(({ url }) => url.slice(baseUrl.length)).sort();
}

describe('docs search file', () => {
	const guides = ['features/specs-and-plans/', 'guides/internal-tools/', 'guides/quickstart/', 'internals/'];
	const notes = ['internal/', 'internal/app-works-build-progress/', 'specs/', 'specs/features/api-keys/spec/'];

	for (const baseUrl of ['/', '/fr/']) {
		it(`keeps the guides and leaves specs and working notes out under ${baseUrl}`, () => {
			assert.deepEqual(searchedRoutes(baseUrl, [...guides, ...notes]), guides);
		});
	}
});
