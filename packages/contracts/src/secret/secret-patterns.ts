/**
 * Secret-pattern scanner — the pure half of the platform's secret-scan
 * helper, shared by every party that must refuse to carry a credential.
 *
 * Moved here verbatim from `packages/agent/src/utils/secret-scan.ts` so the
 * machines that capture on a user's behalf (the node app, which depends on
 * this zero-dependency package but never on `@ever-works/agent`) run the
 * IDENTICAL definition the server runs, instead of a second copy that
 * drifts. The agent-package module re-exports every symbol below, so its
 * import surface is unchanged, and keeps only `assertNoSecrets` — the one
 * helper that needs NestJS.
 *
 * Patterns ride on the AI Conversation feature's existing regex plus the
 * additions explicitly listed in security spec §6:
 *
 *   - sk-…/key-…/token-…/Bearer … (generic OpenAI-ish + JWT-style;
 *                          also covers sk-ant-…/sk-proj-… since they
 *                          start with the sk- prefix)
 *   - AKIA… / ASIA…        (AWS access-key id, long-term / temporary STS)
 *   - ghp_…                (GitHub personal access token, classic)
 *   - gho_…                (GitHub OAuth token)
 *   - ghs_…                (GitHub App installation token, both the opaque form
 *                          and the stateless `ghs_<app id>_<JWT>` one)
 *   - ghu_… / ghr_…        (GitHub App user-to-server / refresh token)
 *   - github_pat_…         (GitHub fine-grained PAT — default since 2022)
 *   - glpat-…              (GitLab personal access token)
 *   - xoxb-… / xoxp-…      (Slack bot / user tokens; also the legacy xoxa-, xoxo-,
 *                          xoxr-, xoxs- ones, xoxe- refresh, xwfp- workflow
 *                          and xapp-<n>- app-level tokens)
 *   - hooks.slack.com/…    (Slack webhook URL — the URL itself is the credential)
 *   - pat_…                (catch-all PAT prefix)
 *   - -----BEGIN … PRIVATE KEY----- (PEM private key block)
 *   - AIza…                (Google API key)
 *   - sk_live_… / rk_live_… / *_test_… (Stripe secret keys — note the
 *                          underscore means the generic sk- does NOT
 *                          catch these)
 *   - npm_…                (npm automation / publish token)
 *   - hf_…                 (HuggingFace token)
 *   - eyJ….….…             (JWT — three base64url segments)
 *   - SK<32 hex>           (Twilio API key sid)
 *   - whsec_…              (webhook signing secret: Stripe, and the Standard
 *                          Webhooks senders that share the prefix)
 *   - SG.….…               (SendGrid API key)
 *   - GOCSPX-…             (Google OAuth client secret)
 *   - dckr_pat_… / dckr_oat_… (Docker Hub personal / organization access token)
 *   - scheme://user:<password>@host (the password only; placeholders are skipped)
 *
 * The exact regexes are intentionally conservative (length floors) to
 * minimize false positives on prose that happens to contain "sk-" or
 * "token-". A real secret usually has ≥10 chars after the prefix.
 */

export interface SecretMatch {
	pattern: string;
	matched: string; // truncated for safe surfacing in error messages
	index: number;
}

interface SecretPattern {
	name: string;
	re: RegExp;
	/**
	 * For a match that needs a second look: how many leading characters are
	 * context to keep (the secret is the rest), or `null` when the value is a
	 * placeholder and not a secret at all. Absent: the whole match is the secret.
	 */
	secretStart?: (match: readonly string[]) => number | null;
}

const PATTERNS: readonly SecretPattern[] = [
	// Password in a connection URL. Only the password is the secret, so the rest of
	// the URL survives a redaction. First in the table, so a password is masked whole
	// before another pattern can take a token-shaped piece out of it. A match starts
	// at `://` and cannot cross a `/`, which keeps hostile input linear. The password
	// runs to the LAST `@` before the path (people paste an unescaped `@`), and
	// `image:tag@sha256:…` is a container digest, not a credential.
	{
		name: 'url_password',
		re: /([A-Za-z0-9+.-]:\/\/([^\s/?#:@"'`<>]*):)([^\s/"'`<>]+)(?=@(?!sha(?:256|512):))/g,
		secretStart: ([, before, user, password]) => (isPlaceholderPassword(user, password) ? null : before.length)
	},
	{
		name: 'generic',
		re: /\b(sk-|key-|token-|Bearer\s+)[A-Za-z0-9_-]{10,}\b/g
	},
	// AKIA = long-term key, ASIA = temporary key issued by AWS STS.
	{ name: 'aws_access_key', re: /\bA(?:KI|SI)A[A-Z0-9]{16}\b/g },
	{ name: 'github_pat_classic', re: /\bghp_[A-Za-z0-9]{36,}\b/g },
	{ name: 'github_oauth', re: /\bgho_[A-Za-z0-9]{36,}\b/g },
	// Security: GitHub App installation token (ghs_) — previously unmatched.
	// Since 2026 every new one is stateless, `ghs_<app id>_<JWT>` (~520 characters
	// with `_`, `-` and two dots); the character class is the one GitHub recommends.
	{ name: 'github_app_token', re: /\bghs_[A-Za-z0-9._-]{36,}\b/g },
	// Same class for the user-to-server token: GitHub announced the same change for it.
	{ name: 'github_user_to_server_token', re: /\bghu_[A-Za-z0-9._-]{36,}\b/g },
	{ name: 'github_refresh_token', re: /\bghr_[A-Za-z0-9]{36,}\b/g },
	// Security: GitHub fine-grained PAT (github_pat_) — the default GitHub
	// token format since 2022; the legacy ghp_ pattern above did not match it.
	{ name: 'github_fine_grained_pat', re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
	// `(?:\b|(?!\w))` here and on the Google key: a token of the minimum length
	// may END in `-`, where a plain `\b` finds no boundary and misses it.
	{ name: 'gitlab_pat', re: /\bglpat-[A-Za-z0-9_-]{20,}(?:\b|(?!\w))/g },
	// `xapp-` needs its version digit: without it, names such as `xapp-symbolic-icons`
	// match. Rotated tokens (`xoxe.xoxb-…`, `xoxe.xapp-1-…`) match from the dot on.
	{ name: 'slack_token', re: /\b(?:xox[abeoprs]|xwfp|xapp-\d)-[A-Za-z0-9-]{10,}\b/g },
	{
		name: 'slack_webhook_url',
		re: /\bhttps:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/T[A-Z0-9]{6,}\/(?:[A-Z0-9]{6,}\/){1,2}([A-Za-z0-9]{20,})\b/g,
		// Slack's own documentation shows `T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX`.
		secretStart: ([, secret]) => (isRepeatedCharacter(secret) ? null : 0)
	},
	{ name: 'generic_pat', re: /\bpat_[A-Za-z0-9]{30,}\b/g },
	// Security: PEM private-key block — the leak the scanner is documented to
	// stop (header comment / spec §6). Literal marker keeps false positives ~0.
	// The match spans the WHOLE block — header, key material and the footer of
	// the same key type — so a redaction removes the key itself, not just its
	// label. A header with no matching footer (a truncated paste) still matches
	// on its own, exactly as before.
	{
		name: 'pem_private_key',
		re: /-----BEGIN ((?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY)-----(?:[\s\S]*?-----END \1-----)?/g
	},
	// Security: Google API key (AIza…) — fixed 4-char prefix + 35 chars.
	{ name: 'google_api_key', re: /\bAIza[0-9A-Za-z_-]{35}(?:\b|(?!\w))/g },
	// Security: Stripe secret/restricted keys — the underscore form (sk_live_…)
	// is NOT caught by the generic sk- prefix above.
	{ name: 'stripe_secret_key', re: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g },
	// Security: npm automation/publish token (npm_…) — high length floor so it
	// does not flag prose like "npm_config" or "npm_lifecycle_event".
	{ name: 'npm_token', re: /\bnpm_[A-Za-z0-9]{36,}\b/g },
	// Security: HuggingFace token (hf_…) — long floor avoids common prefixes.
	{ name: 'huggingface_token', re: /\bhf_[A-Za-z0-9]{30,}\b/g },
	// Security: JWT (three base64url segments) — eyJ is base64 of '{"'.
	{
		name: 'jwt',
		re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
	},
	// Security: Twilio API key SID — SK + exactly 32 hex chars.
	{ name: 'twilio_api_key', re: /\bSK[0-9a-fA-F]{32}\b/g },
	// Stripe issues 32+ characters; Standard Webhooks senders (Svix, Clerk, Resend …)
	// put base64 after the same prefix, hence `+`, `/` and the padding.
	{ name: 'webhook_signing_secret', re: /\bwhsec_[A-Za-z0-9+/]{24,}={0,2}/g },
	{ name: 'sendgrid_api_key', re: /\bSG\.[A-Za-z0-9_-]{20,24}\.[A-Za-z0-9_-]{39,50}(?![A-Za-z0-9_-])/g },
	{ name: 'google_oauth_client_secret', re: /\bGOCSPX-[A-Za-z0-9_-]{28,}(?:\b|(?!\w))/g },
	{ name: 'docker_access_token', re: /\bdckr_[po]at_[A-Za-z0-9_-]{27,}(?:\b|(?!\w))/g }
];

function isRepeatedCharacter(value: string): boolean {
	return /^(.)\1*$/.test(value);
}

/** Words that stand for "put the password here", alone or as `your-password`, `my_secret` … */
const PLACEHOLDER_PASSWORD_RE =
	/^(?:(?:your|my|the|some|db|database|user|secret|strong|replace|with|fake|test|dummy|example)[-_]?)*(?:password|passwd|pass|pwd|secret|token|key|example|placeholder|change[-_]?(?:me|it)|dummy|fake|test|postgres|root|admin|guest|x-oauth-basic)$/i;

/**
 * True for a URL password nobody has to protect: too short to be real, masked
 * already, a variable or template slot, a placeholder word, or the
 * local-development habit of repeating the user name (`postgres:postgres@`).
 * Docs, skills and task descriptions are full of these, and some callers reject
 * the whole save on a match.
 */
function isPlaceholderPassword(user: string, password: string): boolean {
	if (password.length < 4 || isRepeatedCharacter(password)) return true;
	if (password.toLowerCase() === user.toLowerCase()) return true;
	if (/\*{3}|\.{3}|…|redacted/i.test(password)) return true;
	// `${VAR}`, `#{var}`, `{{var}}`, `$(cmd)`, `$VAR`, `{password}`, `[PASSWORD]`, `%VAR%`, `%(name)s`.
	if (/[$#{]\{|\$\(|^\$(?:[A-Za-z_]+|[A-Z0-9_]+)$|^\{.*\}$|^\[.*\]$|^%\w+%$|^%\(/.test(password)) return true;
	// Not a password but a port, with more text before an unrelated `@`: `host:8080?to=a@b`.
	if (/^\d{1,5}[?#\])},;&|\\]/.test(password)) return true;
	return PLACEHOLDER_PASSWORD_RE.test(password);
}

/**
 * Security: defeat encoding / zero-width / homoglyph evasion. A token
 * split by a zero-width space (e.g. `sk-abcdef…`) or built from
 * compatibility/full-width homoglyphs slips past the word-boundary
 * anchored patterns above. NFKC folds compatibility homoglyphs to their
 * canonical form and the strip removes the invisible joiners scanners
 * are blind to. Applied to the WORKING COPY used for pattern matching
 * only; the patterns themselves are unchanged.
 */
function normalizeForScan(s: string): string {
	// Every format character (`\p{Cf}`), not only the common joiners: U+2062
	// (invisible times), U+180E (Mongolian vowel separator) and the tag
	// characters U+E0000 to U+E007F split a token just as well and render as
	// nothing (review of #3145).
	return s.normalize('NFKC').replace(/\p{Cf}/gu, '');
}

/**
 * Scan `body` for secret patterns. Returns all matches across all
 * patterns; empty array means "clean".
 */
export function scanForSecrets(body: string): SecretMatch[] {
	if (!body) return [];
	const scanBody = normalizeForScan(body);
	const out: SecretMatch[] = [];
	for (const { name, re, secretStart } of PATTERNS) {
		const r = new RegExp(re.source, re.flags); // fresh state per call
		let m: RegExpExecArray | null;
		while ((m = r.exec(scanBody)) !== null) {
			const start = secretStart ? secretStart(m) : 0;
			if (start === null) continue;
			out.push({
				pattern: name,
				// A password has no public prefix to show, and a short one would be
				// shown whole: this sample goes into error messages.
				matched: start > 0 ? '***' : truncateForDisplay(m[0]),
				index: m.index + start
			});
		}
	}
	return out;
}

/** True if any secret pattern matches. */
export function containsSecret(body: string): boolean {
	return scanForSecrets(body).length > 0;
}

/**
 * Redact helper for chat / Task description writes — replaces every
 * matched span with `[redacted secret]`. Returns the cleaned body
 * AND the count of redactions so the caller can flag a toast.
 */
export function redactSecrets(body: string): { cleaned: string; redactions: number } {
	if (!body) return { cleaned: body, redactions: 0 };
	// redactSecrets runs on generated/synced CONTENT (data-generator,
	// markdown-generator, github-sync), not just logs, so it MUST NOT mutate
	// legitimate non-secret text — NFKC folding / zero-width stripping would
	// corrupt valid emoji ZWJ sequences, full-width CJK, and ligatures.
	// So: redact the RAW body first (byte-for-byte preserving). Only when the
	// normalized copy catches STRICTLY MORE secrets — i.e. a genuine
	// zero-width / homoglyph EVASION is present — fall back to the normalized
	// redaction (acceptable for that already-suspicious input, and never
	// reached for evasion-free content).
	const raw = redactWith(body);
	const normalized = normalizeForScan(body);
	if (normalized !== body) {
		const norm = redactWith(normalized);
		if (norm.redactions > raw.redactions) return norm;
	}
	return raw;
}

function redactWith(body: string): { cleaned: string; redactions: number } {
	let cleaned = body;
	let count = 0;
	for (const { re, secretStart } of PATTERNS) {
		const r = new RegExp(re.source, re.flags);
		cleaned = cleaned.replace(r, (...match: string[]) => {
			const start = secretStart ? secretStart(match) : 0;
			if (start === null) return match[0];
			count += 1;
			return `${match[0].slice(0, start)}[redacted secret]`;
		});
	}
	return { cleaned, redactions: count };
}

function truncateForDisplay(s: string): string {
	if (s.length <= 12) return s;
	return `${s.slice(0, 6)}…${s.slice(-3)}`;
}
