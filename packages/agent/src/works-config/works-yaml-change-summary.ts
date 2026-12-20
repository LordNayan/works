import { containsSecret } from '../utils/secret-scan';
import { redactBody } from '../utils/redaction';
import { redactUrl } from '../utils/url-credentials';
import {
    WORKS_YAML_ALIASED_VALUE,
    type WorksYamlNotWritable,
    type WorksYamlPathSegment,
} from './works-yaml-patch';

/**
 * The Activity entry of a change `.works/works.yml` could not take in place (APW-18, S1 §8:
 * the refused change is handed to the person). The App source card links to the Work's
 * Activity, and the entry's summary — the one line the feed shows — names the change: the
 * file, the path and the value to write by hand.
 *
 * The summary is shown to everyone who can read the Work, so a value goes into it only as
 * text that cannot carry a secret: a value under a secret-bearing path, a value whose key
 * names say secret, a URL with credentials or a token-like query, and a value the shared
 * secret scan flags are all shown as {@link NOT_WRITABLE_HIDDEN}. Every rule is one the
 * product already applies elsewhere: the key names of `redactBody`, the userinfo rule of
 * `redactUrl`, the shared `containsSecret`.
 */

/** `activity_log.summary` is `varchar(500)` (`entities/activity-log.entity.ts`). */
export const ACTIVITY_SUMMARY_MAX_CHARS = 500;

/** The most of a value a summary shows; a longer one is cut and ends with "…". */
export const NOT_WRITABLE_VALUE_MAX_CHARS = 200;

/** How a value that may hold a secret is shown. */
export const NOT_WRITABLE_HIDDEN = '(hidden)';

/** Path steps whose values are secrets or may be: environment values and secrets. */
const SECRET_PATH_STEPS = new Set(['env', 'secrets']);

/**
 * A query name that carries a signature (`sig`, `signature`, `X-Amz-Signature`, …); the rest
 * are judged by their name as `redactBody` does (`token`, `access_token`, `key`, …).
 */
function signatureName(name: string): boolean {
    const lower = name.toLowerCase();
    return lower === 'sig' || lower.endsWith('signature');
}

/** Whether `redactBody` hides a field of this name (its list and its name patterns). */
function sensitiveName(name: string): boolean {
    const probe = redactBody({ [name]: 0 }) as Record<string, unknown>;
    return probe[name] !== 0;
}

/** A path under env, secrets or build arguments, or through a key whose name says secret. */
function secretBearingPath(path: readonly WorksYamlPathSegment[]): boolean {
    let previous = '';
    for (const step of path) {
        if (typeof step !== 'string') {
            previous = '';
            continue;
        }
        const name = step.toLowerCase();
        if (SECRET_PATH_STEPS.has(name)) return true;
        if (name === 'buildargs' || name === 'build_args') return true;
        if (name === 'args' && previous === 'build') return true;
        if (sensitiveName(step)) return true;
        previous = name;
    }
    return false;
}

/** A query string whose names carry a token, a key or a signature. */
function tokenQuery(text: string): boolean {
    const at = text.indexOf('?');
    if (at < 0) return false;
    const query = text.slice(at + 1).split('#')[0];
    for (const name of new URLSearchParams(query).keys()) {
        if (signatureName(name) || sensitiveName(name)) return true;
    }
    return false;
}

/** A text that is, or holds, a credential. */
function secretText(text: string): boolean {
    return redactUrl(text) !== text || tokenQuery(text) || containsSecret(text);
}

/** Every text in a value (keys are judged by `redactBody`). */
function textsOf(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') {
        out.push(value);
    } else if (Array.isArray(value)) {
        for (const item of value) textsOf(item, out);
    } else if (value !== null && typeof value === 'object') {
        for (const item of Object.values(value as Record<string, unknown>)) textsOf(item, out);
    }
    return out;
}

/** Whether a change's value may hold a secret, so that it is never shown or kept. */
export function notWritableValueHidden(change: WorksYamlNotWritable): boolean {
    if (change.value === undefined) return false;
    if (secretBearingPath(change.path)) return true;
    const value = change.value;
    if (value !== null && typeof value === 'object') {
        if (JSON.stringify(redactBody(value)) !== JSON.stringify(value)) return true;
    }
    return textsOf(value).some(secretText);
}

/** `text` cut to at most `max` characters (code points), ending with "…" when cut. */
function cut(text: string, max: number): string {
    const characters = Array.from(text);
    return characters.length <= max ? text : `${characters.slice(0, max - 1).join('')}…`;
}

/** A value as the file would hold it: plain when it is one line of text, else compact JSON. */
function plainValue(value: unknown): string {
    if (typeof value === 'string') {
        const plain = value !== '' && value.trim() === value && !/[\u0000-\u001f]/u.test(value);
        return plain ? value : JSON.stringify(value);
    }
    if (value === null || typeof value !== 'object') return String(value);
    return JSON.stringify(value);
}

/** The value as a summary shows it: {@link NOT_WRITABLE_HIDDEN}, or at most 200 characters. */
export function notWritableValueText(change: WorksYamlNotWritable): string {
    if (notWritableValueHidden(change)) return NOT_WRITABLE_HIDDEN;
    return cut(plainValue(change.value), NOT_WRITABLE_VALUE_MAX_CHARS);
}

/**
 * The summary of the failed Activity entry: `lead`, then the file, the path (joined with
 * dots), the value and why. Never longer than the column; the full value is in the entry's
 * details ({@link notWritableDetails}).
 */
export function notWritableSummary(lead: string, change: WorksYamlNotWritable): string {
    const path = change.path.map(String).join('.');
    const why =
        change.reason === WORKS_YAML_ALIASED_VALUE
            ? 'it is reached through a YAML alias'
            : 'it cannot be changed without writing the file anew';
    const what =
        change.value === undefined
            ? `remove ${path} from it by hand`
            : `set ${path} to ${notWritableValueText(change)} in it by hand`;
    return cut(
        `${lead}: .works/works.yml was left as it is; ${what} (${why}).`,
        ACTIVITY_SUMMARY_MAX_CHARS,
    );
}

/**
 * The change as the entry's details keep it: the reason, the path and the whole value — or,
 * for a value that may hold a secret, `valueHidden: true` and no value, since the details
 * travel with the entry to every reader of the feed.
 */
export function notWritableDetails(change: WorksYamlNotWritable): Record<string, unknown> {
    const kept: Record<string, unknown> = { reason: change.reason, path: [...change.path] };
    if (change.value === undefined) return kept;
    if (notWritableValueHidden(change)) return { ...kept, valueHidden: true };
    return { ...kept, value: change.value };
}
