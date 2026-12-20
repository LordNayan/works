/**
 * Strip `user:password@` from a URL before it is shown, stored or logged.
 *
 * Applied with a regex rather than via `URL`, deliberately: a value that fails
 * to parse can still contain a credential, and that is exactly the value most
 * likely to be echoed verbatim into an error message. Redaction has to work on
 * the string, not on the parse.
 *
 * This exists because the credential check itself was the leak — the first
 * version of the refusal interpolated the whole URL into a message that is
 * returned by the API, written to the package row and printed to the log. A
 * check that reports the secret it is protecting is worse than no check.
 */
export function redactUrl(value: string): string {
    // Matches ALL userinfo before `@`, not only `user:password`. A
    // token-only credential — `https://ghp_xxxx@host/repo.git`, which is how
    // GitHub PATs are normally embedded — has no colon, so a pattern
    // requiring one left it in the message, the response body and the log.
    // The `@` is what makes something userinfo; the colon is optional.
    return value.replace(/(\/\/)[^/@\s]+@/gu, '$1<redacted>@');
}
