import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';

const MESSAGES = join(process.cwd(), 'messages');
const NAMESPACE = 'anonymousAccount';
const BRANCHING_TYPES = new Set(['plural', 'select', 'selectordinal']);
const NUMERIC_TYPES = new Set(['plural', 'selectordinal', 'number']);
const QUOTE_OPENERS = new Set(['{', '}', '#', '|']);

type MessageTree = { [key: string]: string | MessageTree };
type SampleValue = string | number | ((chunks: string) => string);
type RuntimeMarkup = (key: string, values: Record<string, SampleValue>) => string;

function readNamespace(file: string): MessageTree {
    const messages = JSON.parse(readFileSync(join(MESSAGES, file), 'utf8'));
    return messages[NAMESPACE] ?? {};
}

function leavesOf(tree: MessageTree, prefix = ''): Map<string, string> {
    const leaves = new Map<string, string>();
    for (const [key, value] of Object.entries(tree)) {
        const path = `${prefix}${key}`;
        if (typeof value === 'string') {
            leaves.set(path, value);
            continue;
        }
        for (const [childPath, childValue] of leavesOf(value, `${path}.`)) {
            leaves.set(childPath, childValue);
        }
    }
    return leaves;
}

/**
 * The ICU arguments of a message, as `name` or `name:type`. Branch selectors are left out on
 * purpose: each language picks its own plural categories (Russian needs `few` and `many`).
 */
class IcuArguments {
    private position = 0;
    private readonly found = new Set<string>();

    constructor(private readonly text: string) {}

    static of(text: string): string[] {
        const reader = new IcuArguments(text);
        reader.readMessage();
        return [...reader.found].sort();
    }

    private readMessage(): void {
        while (this.position < this.text.length) {
            const char = this.text[this.position];
            if (char === '}') {
                return;
            }
            if (char === '{') {
                this.readArgument();
                continue;
            }
            if (char === "'") {
                this.skipQuote();
                continue;
            }
            this.position += 1;
        }
    }

    private readArgument(): void {
        this.position += 1;
        const name = this.readUntilDelimiter();
        if (this.takeClosingBrace()) {
            this.found.add(name);
            return;
        }
        this.position += 1;
        const type = this.readUntilDelimiter();
        this.found.add(`${name}:${type}`);
        if (this.takeClosingBrace()) {
            return;
        }
        this.position += 1;
        if (BRANCHING_TYPES.has(type)) {
            this.readBranches();
            return;
        }
        this.readUntilDelimiter();
        this.takeClosingBrace();
    }

    private readBranches(): void {
        while (this.position < this.text.length) {
            this.skipUntil((char) => char === '{' || char === '}');
            if (this.takeClosingBrace()) {
                return;
            }
            this.position += 1;
            this.readMessage();
            this.takeClosingBrace();
        }
    }

    private skipQuote(): void {
        const next = this.text[this.position + 1];
        if (next === "'") {
            this.position += 2;
            return;
        }
        if (!QUOTE_OPENERS.has(next)) {
            this.position += 1;
            return;
        }
        this.position += 1;
        this.skipUntil((char) => char === "'");
        this.position += 1;
    }

    private readUntilDelimiter(): string {
        const start = this.position;
        this.skipUntil((char) => char === ',' || char === '}');
        return this.text.slice(start, this.position).trim();
    }

    private skipUntil(isStop: (char: string) => boolean): void {
        while (this.position < this.text.length && !isStop(this.text[this.position])) {
            this.position += 1;
        }
    }

    private takeClosingBrace(): boolean {
        if (this.text[this.position] !== '}') {
            return false;
        }
        this.position += 1;
        return true;
    }
}

function tagsOf(message: string): string[] {
    const names = [...message.matchAll(/<(\w+)>/g)].map((match) => match[1]);
    return [...new Set(names)].sort();
}

function sampleValuesFor(message: string): Record<string, SampleValue> {
    const values: Record<string, SampleValue> = {};
    for (const argument of IcuArguments.of(message)) {
        const [name, type] = argument.split(':');
        const isNumeric = NUMERIC_TYPES.has(type);
        if (isNumeric) {
            values[name] = 3;
            continue;
        }
        values[name] = 'sample';
    }
    for (const tag of tagsOf(message)) {
        values[tag] = (chunks) => chunks;
    }
    return values;
}

function formattingErrorsOf(
    locale: string,
    tree: MessageTree,
    english: Map<string, string>,
): string[] {
    const errors: string[] = [];
    const translated = leavesOf(tree);
    let current = '';
    const translate = createTranslator({
        locale,
        messages: tree,
        onError: (error) => errors.push(`${current}: ${error.message}`),
    });
    for (const [key, text] of english) {
        if (!translated.has(key)) {
            continue;
        }
        current = key;
        // next-intl types the key against the literal key union; these keys are read at runtime.
        (translate.markup as unknown as RuntimeMarkup)(key, sampleValuesFor(text));
    }
    return errors;
}

const english = leavesOf(readNamespace('en.json'));
const otherLanguages = readdirSync(MESSAGES).filter(
    (file) => file.endsWith('.json') && file !== 'en.json',
);

describe('the temporary account messages', () => {
    it('are read from en.json', () => {
        expect(english.size).toBeGreaterThan(0);
    });

    it.each(otherLanguages)('%s translates every one of them', (file) => {
        const translated = leavesOf(readNamespace(file));
        const missing = [...english.keys()].filter((key) => !translated.get(key)?.trim());
        const leftInEnglish = [...english].filter(([key, text]) => translated.get(key) === text);

        expect(missing).toEqual([]);
        expect(leftInEnglish.map(([key]) => key)).toEqual([]);
    });

    it.each(otherLanguages)('%s keeps the placeholders and tags of each', (file) => {
        const translated = leavesOf(readNamespace(file));
        const changed: string[] = [];
        for (const [key, text] of english) {
            const translation = translated.get(key);
            if (translation === undefined) {
                continue;
            }
            const sameArguments =
                IcuArguments.of(translation).join() === IcuArguments.of(text).join();
            const sameTags = tagsOf(translation).join() === tagsOf(text).join();
            if (!sameArguments || !sameTags) {
                changed.push(key);
            }
        }

        expect(changed).toEqual([]);
    });

    it.each(otherLanguages)('%s formats each of them without an error', (file) => {
        const locale = file.replace(/\.json$/, '');

        expect(formattingErrorsOf(locale, readNamespace(file), english)).toEqual([]);
    });
});
