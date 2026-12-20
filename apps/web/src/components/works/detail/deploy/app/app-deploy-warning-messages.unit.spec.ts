import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createTranslator } from 'next-intl';
import { APP_DEPLOY_WARNING_CODES, APP_DEPLOY_WARNING_MESSAGE_LEAVES } from '@ever-works/contracts';

/**
 * APW-15 — the deploy-warning message catalogue guard.
 *
 * `APP_DEPLOY_WARNING_CODES` (contracts) lists the deploy warnings that have
 * their own sentence in every locale, under
 * `dashboard.workDetail.appDeploy.warnings.<leaf>`. This spec holds four lines:
 *
 * 1. **One leaf per code, and no other leaf**, in all 21 locale files, named by
 *    `APP_DEPLOY_WARNING_MESSAGE_LEAVES` — the map is the contract's, not retyped.
 * 2. **The leaf names are camelCase**, with no literal `.`.
 * 3. **Every sentence parses and fills in** through a real `createTranslator`,
 *    with its placeholder signature equal to `en`'s. next-intl returns the raw
 *    template, silently, when a value is missing, so a raw template is a failure.
 * 4. **A `{reason, select, …}` sentence has a case for every reason the
 *    deployer sends.** `volume_state_unknown` names why the claim list failed:
 *    `forbidden`, `timeout` or `other` (`AppVolumeStateReason` in the Kubernetes
 *    plugin's `app-volume-state.ts`). A locale that dropped the `forbidden` case
 *    would still parse, and would quietly say "could not be listed" instead of
 *    "may not list", so each reason must render its own sentence.
 *
 * The older deploy warnings have no leaf yet (see the contract's comment); they
 * join `APP_DEPLOY_WARNING_CODES` when a screen shows them.
 */

// Vitest's root is `apps/web` (see vitest.config.ts), so the bundle directory
// resolves off the cwd rather than import.meta.url.
const MESSAGES_DIR = resolve(process.cwd(), 'messages');

const NAMESPACE = 'dashboard.workDetail.appDeploy.warnings';

/** The reasons `volume_state_unknown` carries, in the deployer's own words. */
const VOLUME_STATE_REASONS = ['forbidden', 'timeout', 'other'] as const;

/** Values for the select arguments a warning sentence may declare. */
const SELECT_VALUES: Record<string, readonly string[]> = {
    reason: VOLUME_STATE_REASONS,
};

type Tree = { [key: string]: Tree | string };

const locales = readdirSync(MESSAGES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace('.json', ''))
    .sort();

function readMessages(locale: string): { dashboard: Record<string, Tree> } {
    return JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as {
        dashboard: Record<string, Tree>;
    };
}

function readWarnings(messages: {
    dashboard: Record<string, Tree>;
}): Record<string, unknown> | undefined {
    const appDeploy = (messages.dashboard.workDetail as Tree | undefined)?.appDeploy as
        Tree | undefined;
    return appDeploy?.warnings as Record<string, unknown> | undefined;
}

/**
 * A message's argument signature, e.g. `['select:reason', 'var:claim']`.
 *
 * Only `{name}` and `{name, <format>` count as arguments, so the text of a
 * select case (`forbidden {The cluster …}`) is never read as one.
 */
function signatures(message: string): string[] {
    const found: string[] = [];

    for (const match of message.matchAll(
        /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\}|,\s*(select|plural|selectordinal|number|date|time)\b)/g,
    )) {
        found.push(`${match[2] ?? 'var'}:${match[1]}`);
    }

    return found.sort();
}

/** Every combination of select values a message declares, each with plain words for its other arguments. */
function valueSets(message: string): Record<string, string | number>[] {
    let sets: Record<string, string | number>[] = [{}];

    for (const signature of signatures(message)) {
        const [format, name] = signature.split(':');

        if (format === 'select') {
            const options = SELECT_VALUES[name] ?? ['other'];
            sets = sets.flatMap((set) => options.map((option) => ({ ...set, [name]: option })));
        } else {
            const value =
                format === 'plural' || format === 'selectordinal' || format === 'number'
                    ? 2
                    : 'value';
            sets = sets.map((set) => ({ ...set, [name]: value }));
        }
    }

    return sets;
}

const LEAVES = APP_DEPLOY_WARNING_CODES.map((code) => APP_DEPLOY_WARNING_MESSAGE_LEAVES[code]);

describe('Deploy warning messages — the APW-15 catalogue', () => {
    it('covers every locale bundled in the app', () => {
        // A guard on the guard: if locales stop being discovered, everything
        // below would pass with nothing checked.
        expect(locales.length).toBeGreaterThanOrEqual(21);
        expect(locales).toContain('en');
    });

    it('names one camelCase leaf per warning code', () => {
        expect(LEAVES.length).toBe(APP_DEPLOY_WARNING_CODES.length);
        expect(new Set(LEAVES).size).toBe(LEAVES.length);

        for (const leaf of LEAVES) {
            expect(leaf).toMatch(/^[a-z][A-Za-z0-9]*$/);
        }
    });

    for (const locale of locales) {
        it(`${locale} — holds exactly one leaf per warning code`, () => {
            const warnings = readWarnings(readMessages(locale));

            expect(warnings, `${locale} has no ${NAMESPACE}`).toBeDefined();
            expect(Object.keys(warnings ?? {}).sort()).toEqual([...LEAVES].sort());

            for (const leaf of LEAVES) {
                expect(typeof warnings?.[leaf], `${locale} ${leaf}`).toBe('string');
            }
        });

        it(`${locale} — every warning fills in, with en's arguments and a sentence per reason`, () => {
            const messages = readMessages(locale);
            const en = readMessages('en');
            const invalid: string[] = [];
            const raw: string[] = [];
            const drift: string[] = [];
            const sameAcrossReasons: string[] = [];

            for (const leaf of LEAVES) {
                const full = `${NAMESPACE}.${leaf}`;
                const message = readWarnings(messages)?.[leaf] as string;
                const enMessage = readWarnings(en)?.[leaf] as string;

                if (signatures(message).join(',') !== signatures(enMessage).join(',')) {
                    drift.push(
                        `${full}: expected [${signatures(enMessage).join(',')}] received [${signatures(message).join(',')}]`,
                    );
                }

                const t = createTranslator({
                    locale,
                    messages,
                    namespace: NAMESPACE,
                    onError: (error) => {
                        const text = String(error?.message ?? error);
                        if (text.includes('INVALID_MESSAGE')) {
                            invalid.push(`${full}: ${text}`);
                        }
                    },
                });

                // next-intl types `t` against the literal key union; this spec
                // walks keys taken from the contract at runtime.
                const translate = t as unknown as (
                    k: string,
                    v?: Record<string, unknown>,
                ) => string;
                const rendered = valueSets(enMessage).map((values) => translate(leaf, values));

                for (const sentence of rendered) {
                    if (sentence.includes('{')) {
                        raw.push(`${full}: ${sentence}`);
                    }
                }

                if (new Set(rendered).size !== rendered.length) {
                    sameAcrossReasons.push(
                        `${full}: ${rendered.length} values gave ${new Set(rendered).size} sentences`,
                    );
                }
            }

            expect(invalid, `${locale} has invalid ICU messages`).toEqual([]);
            expect(raw, `${locale} rendered a raw template (a value was not supplied)`).toEqual([]);
            expect(drift, `${locale} uses other arguments than en`).toEqual([]);
            expect(sameAcrossReasons, `${locale} lost a select case`).toEqual([]);
        });
    }
});
