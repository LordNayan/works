import { describe, expect, it } from 'vitest';

import { containsSecret, redactSecrets, scanForSecrets } from '../secret-patterns.js';

/**
 * The scanner moved here from the agent package so the node app can run the
 * identical definition. These cases are the agent-package spec's own, ported
 * one-for-one, plus the patterns that spec never exercised — so a pattern or
 * a length floor lost in the move fails HERE, not in production.
 */
describe('secret-patterns — every pattern survives the move', () => {
	const cases: Array<[string, string, string]> = [
		['OpenAI-style sk- key', 'use sk-abc123xyz9876543 to call', 'generic'],
		['Bearer header', 'Authorization: Bearer abcdefghijklmno', 'generic'],
		['AWS access key id', 'AKIAABCDEFGHIJ123456', 'aws_access_key'],
		['GitHub PAT classic', `ghp_${'x'.repeat(36)}`, 'github_pat_classic'],
		['GitHub OAuth', `gho_${'x'.repeat(36)}`, 'github_oauth'],
		['GitHub App token', `ghs_${'x'.repeat(36)}`, 'github_app_token'],
		['GitHub fine-grained PAT', `github_pat_${'A'.repeat(30)}`, 'github_fine_grained_pat'],
		['GitLab PAT', 'glpat-abcdefghijklmnopqrst', 'gitlab_pat'],
		['Slack bot token', 'xoxb-1234567890-abcdef', 'slack_token'],
		['Generic PAT', 'pat_abcdefghijklmnopqrstuvwxyz0123456789', 'generic_pat'],
		['PEM private key', '-----BEGIN RSA PRIVATE KEY-----', 'pem_private_key'],
		['Google API key', `AIza${'b'.repeat(35)}`, 'google_api_key'],
		['Stripe secret key', `sk_live_${'c'.repeat(16)}`, 'stripe_secret_key'],
		['npm token', `npm_${'d'.repeat(36)}`, 'npm_token'],
		['HuggingFace token', `hf_${'e'.repeat(30)}`, 'huggingface_token'],
		['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop', 'jwt'],
		['Twilio API key sid', `SK${'a'.repeat(32)}`, 'twilio_api_key']
	];

	it.each(cases)('detects %s', (_label, body, pattern) => {
		const hits = scanForSecrets(body);
		expect(hits.some((hit) => hit.pattern === pattern)).toBe(true);
	});

	it('keeps the length floors — a prefix alone is prose, not a secret', () => {
		expect(scanForSecrets('Please paste your token here.')).toEqual([]);
		expect(scanForSecrets('npm_config_cache and npm_lifecycle_event')).toEqual([]);
		expect(scanForSecrets('see the key-takeaways doc')).toEqual([]);
		expect(scanForSecrets(`ghp_${'x'.repeat(35)}`)).toEqual([]);
	});

	it('returns the matched index and a display-truncated sample', () => {
		const hits = scanForSecrets('prefix sk-aaaaaaaaaaaaaa suffix');
		expect(hits[0].index).toBe(7);
		expect(scanForSecrets(`ghp_${'x'.repeat(50)}`)[0].matched).toMatch(/…/);
	});

	it('containsSecret is the boolean view of the scan', () => {
		expect(containsSecret('AKIAABCDEFGHIJ123456')).toBe(true);
		expect(containsSecret('## My Agent\nNo secrets here.')).toBe(false);
		expect(containsSecret('')).toBe(false);
	});
});

describe('redactSecrets', () => {
	it('replaces matched spans and counts them', () => {
		const { cleaned, redactions } = redactSecrets('use sk-abc123xyz98765 and AKIAABCDEFGHIJ123456');
		expect(redactions).toBe(2);
		expect(cleaned).not.toContain('AKIA');
		expect(cleaned).toContain('[redacted secret]');
	});

	it.each([
		['Google API key', `AIza${'b'.repeat(34)}-`],
		['GitLab PAT', `glpat-${'b'.repeat(19)}-`]
	])('redacts a minimum-length %s that ends in a dash', (_label, key) => {
		for (const after of ['', ' ', '`', '"', '.']) {
			expect(redactSecrets(`key=${key}${after}`).cleaned).toBe(`key=[redacted secret]${after}`);
		}
	});

	it('is a no-op on clean prose and on legitimate Unicode', () => {
		expect(redactSecrets('clean prose')).toEqual({ cleaned: 'clean prose', redactions: 0 });
		const family = 'Team \u{1F468}‍\u{1F469}‍\u{1F467} shipped ＡＢＣ today.';
		expect(redactSecrets(family)).toEqual({ cleaned: family, redactions: 0 });
	});

	it('redacts a whole PEM private-key block — the key material and footer, not just the header', () => {
		const payload = 'MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun';
		const block = [
			'-----BEGIN RSA PRIVATE KEY-----',
			payload,
			'Vl9GQUtFX0tFWV9NQVRFUklBTF9GT1JfVEVTVFNfT05MWQ==',
			'-----END RSA PRIVATE KEY-----'
		].join('\n');
		const { cleaned, redactions } = redactSecrets(`config:\n${block}\ntrailing prose`);
		expect(redactions).toBe(1);
		expect(cleaned).toBe('config:\n[redacted secret]\ntrailing prose');
		expect(cleaned).not.toContain(payload);
		expect(cleaned).not.toContain('END RSA PRIVATE KEY');
	});

	it('redacts every block separately and handles an escaped-newline key and an unmatched header', () => {
		const pkcs8 = '-----BEGIN PRIVATE KEY-----\\nQUJDREVGR0g=\\n-----END PRIVATE KEY-----';
		const openssh = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA==\n-----END OPENSSH PRIVATE KEY-----';
		const { cleaned, redactions } = redactSecrets(`a ${pkcs8} b ${openssh} c`);
		expect(redactions).toBe(2);
		expect(cleaned).toBe('a [redacted secret] b [redacted secret] c');

		const truncated = redactSecrets('-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE');
		expect(truncated.redactions).toBe(1);
		expect(truncated.cleaned).not.toContain('BEGIN EC PRIVATE KEY');
	});

	it('pairs a block with the footer of its own key type only', () => {
		const rsa = '-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----';
		const body = `-----BEGIN EC PRIVATE KEY-----\nBBBB\n${rsa}`;
		const hits = scanForSecrets(body).filter((hit) => hit.pattern === 'pem_private_key');
		// The EC header has no EC footer, so it is flagged on its own; the RSA
		// block is still flagged (and redacted) whole.
		expect(hits).toHaveLength(2);
		const { cleaned } = redactSecrets(body);
		expect(cleaned).not.toContain('PRIVATE KEY-----');
	});

	it('defeats a zero-width split token without keeping the invisible joiner', () => {
		const token = 'sk-​abcdefghij1234567890';
		expect(containsSecret(token)).toBe(true);
		const { cleaned, redactions } = redactSecrets(`prefix ${token} suffix`);
		expect(redactions).toBeGreaterThan(0);
		expect(cleaned).not.toContain('abcdefghij1234567890');
		expect(cleaned).not.toContain('​');
	});
});

/**
 * Every fake credential below is assembled at run time, so no key-shaped text
 * sits in this file for a secret scanner (or push protection) to stop on.
 */
describe('secret-patterns — vendor formats added after the move', () => {
	const ALNUM = 'aB3dE6gH9jK2mN5pQ8sT1vW4xY7z';
	const UPPER = 'A1B2C3D4E5F6G7H8J9K0';
	/** `length` mixed characters, never one character repeated. */
	const chars = (length: number, alphabet = ALNUM): string =>
		alphabet.repeat(Math.ceil(length / alphabet.length)).slice(0, length);
	const join = (...parts: string[]): string => parts.join('');

	const jwt = [join('ey', 'J', chars(40)), join('ey', 'J', chars(380)), `${chars(40)}_-${chars(42)}`].join('.');
	const slackHook = (kind: string, ...path: string[]): string =>
		['https:/', 'hooks.slack.com', kind, ...path].join('/');

	const cases: Array<[string, string, string]> = [
		['AWS temporary access key id', join('AS', 'IA', chars(16, UPPER)), 'aws_access_key'],
		['GitHub user-to-server token', join('gh', 'u_', chars(36)), 'github_user_to_server_token'],
		['GitHub refresh token', join('gh', 'r_', chars(76)), 'github_refresh_token'],
		['GitHub stateless installation token', join('gh', 's_', '1234567_', jwt), 'github_app_token'],
		['Slack legacy workspace token', join('xo', 'xa-2-', chars(40)), 'slack_token'],
		['Slack legacy refresh token', join('xo', 'xr-', chars(40)), 'slack_token'],
		['Slack session token', join('xo', 'xs-', '1234567890-1234567890-', chars(32)), 'slack_token'],
		['Slack rotation refresh token', join('xo', 'xe-1-', chars(146)), 'slack_token'],
		['Slack workflow token', join('xw', 'fp-', chars(40)), 'slack_token'],
		['Slack app-level token', join('xa', 'pp-1-', 'A0123456789-1234567890123-', chars(64)), 'slack_token'],
		[
			'Slack incoming webhook',
			slackHook('services', `T${chars(10, UPPER)}`, `B${chars(10, UPPER)}`, chars(24)),
			'slack_webhook_url'
		],
		[
			'Slack workflow webhook',
			slackHook('workflows', `T${chars(10, UPPER)}`, `A${chars(10, UPPER)}`, '123456789012345678', chars(24)),
			'slack_webhook_url'
		],
		[
			'Slack trigger webhook',
			slackHook('triggers', `T${chars(10, UPPER)}`, '1234567890123', chars(32)),
			'slack_webhook_url'
		],
		['Stripe webhook secret', join('wh', 'sec_', chars(32)), 'webhook_signing_secret'],
		['Standard Webhooks secret', join('wh', 'sec_', chars(20), '+/', chars(21), '='), 'webhook_signing_secret'],
		['SendGrid API key', [join('S', 'G'), chars(22), chars(43)].join('.'), 'sendgrid_api_key'],
		['Google OAuth client secret', join('GOC', 'SPX-', chars(28)), 'google_oauth_client_secret'],
		['Docker Hub personal token', join('dckr', '_pat_', chars(27)), 'docker_access_token'],
		['Docker Hub organization token', join('dckr', '_oat_', chars(32)), 'docker_access_token']
	];

	it.each(cases)('detects and fully redacts a %s', (_label, secret, pattern) => {
		const hits = scanForSecrets(`value: ${secret} end`);
		expect(hits.map((hit) => hit.pattern)).toEqual([pattern]);
		expect(hits[0].matched).not.toBe(secret);
		for (const after of ['', ' ', '"', '`', ')', '.', ',']) {
			expect(redactSecrets(`"${secret}${after}`)).toEqual({
				cleaned: `"[redacted secret]${after}`,
				redactions: 1
			});
		}
	});

	it.each([
		['Google OAuth client secret', join('GOC', 'SPX-', chars(27), '-')],
		['Docker Hub token', join('dckr', '_pat_', chars(26), '-')],
		['SendGrid API key', [join('S', 'G'), chars(22), `${chars(42)}-`].join('.')]
	])('redacts a minimum-length %s that ends in a dash', (_label, secret) => {
		expect(redactSecrets(`key=${secret} x`).cleaned).toBe('key=[redacted secret] x');
	});

	it('masks the token of a rotated Slack credential behind its `xoxe.` prefix', () => {
		const rotated = join('xo', 'xe.', 'xo', 'xb-1-', chars(160));
		expect(redactSecrets(rotated)).toEqual({ cleaned: 'xoxe.[redacted secret]', redactions: 1 });
	});

	it.each([
		['a bare prefix', 'prefixes: ghu_, ghr_, ASIA, xapp-, whsec_, SG., GOCSPX-, dckr_pat_'],
		['a test double', 'ghu_user_token whsec_test whsec_abcdefg1234567'],
		['an XApp package name', 'xapp-symbolic-icons and xapp-status-applet'],
		['a word that starts with ASIA', 'ASIA/KOLKATA, ASIAPACIFIC'],
		['a dotted name', 'SG.Region.SouthEast'],
		['the Slack documentation sample', slackHook('services', 'T00000000', 'B00000000', 'X'.repeat(24))],
		['a Slack slash-command URL', slackHook('commands', 'T12345678', '1234567890', chars(24))]
	])('leaves %s alone', (_label, text) => {
		expect(redactSecrets(text)).toEqual({ cleaned: text, redactions: 0 });
	});
});

describe('secret-patterns — passwords in connection URLs', () => {
	const url = (scheme: string, userinfo: string, rest: string): string =>
		`${scheme}:${'/'.repeat(2)}${userinfo}@${rest}`;
	const password = ['Xk', '29', 'fQ', 'vT', '7m'].join('');

	it.each([
		['Postgres', 'postgres', 'app', 'db.internal:5432/prod?sslmode=require'],
		['MongoDB SRV', 'mongodb+srv', 'svc', 'cluster0.abcde.mongodb.net/app'],
		['Redis without a user', 'redis', '', 'cache.internal:6379/0'],
		['an https remote', 'https', 'deploy', 'git.example.org/acme/site.git'],
		['a local database', 'mysql', 'root', 'localhost:3306/app']
	])('masks only the password of %s', (_label, scheme, user, rest) => {
		const text = `DATABASE_URL="${url(scheme, `${user}:${password}`, rest)}" # prod`;
		expect(redactSecrets(text)).toEqual({
			cleaned: `DATABASE_URL="${url(scheme, `${user}:[redacted secret]`, rest)}" # prod`,
			redactions: 1
		});
	});

	it('points at the password and never shows it, however short', () => {
		for (const value of [password, 'p4ss']) {
			const text = url('postgres', `app:${value}`, 'db/app');
			expect(scanForSecrets(text)).toEqual([
				{ pattern: 'url_password', matched: '***', index: text.indexOf(value) }
			]);
		}
	});

	it('masks a password with an unescaped `@`, and one that holds a token, as a whole', () => {
		expect(redactSecrets(url('postgres', `app:${password}@9!`, 'db/app')).cleaned).toBe(
			url('postgres', 'app:[redacted secret]', 'db/app')
		);
		const token = ['gh', 's_', 'a1'.repeat(18)].join('');
		expect(redactSecrets(url('https', `x-access-token:${token}`, 'github.com/o/r.git'))).toEqual({
			cleaned: url('https', 'x-access-token:[redacted secret]', 'github.com/o/r.git'),
			redactions: 1
		});
	});

	it('masks each URL on a line, and is stable when run twice', () => {
		const line = `${url('amqp', `a:${password}`, 'mq/v')},${url('redis', `:${password}`, 'r:6379')}`;
		const once = redactSecrets(line);
		expect(once.redactions).toBe(2);
		expect(once.cleaned).not.toContain(password);
		expect(redactSecrets(once.cleaned)).toEqual({ cleaned: once.cleaned, redactions: 0 });
	});

	it.each([
		'password',
		'PASSWORD',
		'your-password',
		'mysecretpassword',
		'changeme',
		'CHANGE_ME',
		'pass',
		'pw',
		'****',
		'xxxxxxxx',
		'ghs_...',
		'[YOUR-PASSWORD]',
		'[REDACTED]',
		'{password}',
		'${DB_PASSWORD}',
		'${DB_PASSWORD:-dev}',
		'{{password}}',
		'#{password}',
		'$(cat',
		'$DB_PASSWORD',
		'$pass',
		'%DB_PASSWORD%',
		'%(password)s',
		'%s',
		'<password>',
		'x-oauth-basic'
	])('skips the placeholder %s', (value) => {
		const text = url('postgres', `user:${value}`, 'localhost:5432/app');
		expect(redactSecrets(text)).toEqual({ cleaned: text, redactions: 0 });
	});

	it.each([
		['the user name repeated', url('postgres', 'ever:ever', 'localhost/ever')],
		['a user without a password', url('ssh', 'git', 'github.com:22/o/r.git')],
		['a port before a query with an `@`', `http:${'/'.repeat(2)}host:8080?to=a@b.c`],
		['a port inside a Markdown link', `[http:${'/'.repeat(2)}host:8080](mailto:me@host.io)`],
		['a path with an `@`', `http:${'/'.repeat(2)}localhost:3000/@team/page`],
		['a container image digest', url('docker', 'node:26-alpine', `sha256:${'0a'.repeat(32)}`)]
	])('skips %s', (_label, text) => {
		expect(redactSecrets(text)).toEqual({ cleaned: text, redactions: 0 });
	});

	it('stays linear on hostile input', () => {
		const hostile = [
			`a:${'/'.repeat(2)}`.repeat(60_000),
			`a:${'/'.repeat(2)}b:${'c'.repeat(300_000)}`,
			`a:${'/'.repeat(2)}b:${'@'.repeat(150_000)}${'secret'.repeat(20_000)}`
		];
		const started = performance.now();
		for (const text of hostile) scanForSecrets(text);
		// Linear work is a few milliseconds; a quadratic retry would take minutes.
		expect(performance.now() - started).toBeLessThan(5_000);
	});
});
