import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import deepmerge from 'deepmerge';
import type { AbstractIntlMessages } from 'next-intl';
import type en from '../../../messages/en.json';

const MESSAGES_DIR = resolve(process.cwd(), 'messages');

type Messages = typeof en;

function readJson(locale: string): unknown {
    const text = readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8');
    return JSON.parse(text);
}

export function localeNames(): string[] {
    return readdirSync(MESSAGES_DIR)
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.replace('.json', ''))
        .sort();
}

export function readLocaleBundle(locale: string): AbstractIntlMessages {
    return readJson(locale) as AbstractIntlMessages;
}

/** The messages a page renders with in `locale`: English under the locale's own copy, merged as `src/i18n/request.ts` does. */
export function localeMessages(locale: string): Messages {
    const english = readJson('en') as Messages;
    const own = readJson(locale) as Partial<Messages>;
    return deepmerge<Messages>(english, own);
}
