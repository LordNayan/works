import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    ACCOUNT_REQUIRED_ACTIONS,
    accountRequiredKey,
    accountRequiredKeyFromText,
    accountRequiredMessageOf,
} from './account-required';

const MESSAGES = join(process.cwd(), 'messages');

describe('accountRequiredKey', () => {
    it.each(ACCOUNT_REQUIRED_ACTIONS)('names the message of a refused %s', (action) => {
        expect(accountRequiredKey('ACCOUNT_REQUIRED', action)).toBe(action);
    });

    it.each([
        ['another code', 'DEMO_DISABLED', 'publish'],
        ['no code', undefined, 'publish'],
        ['an action this version does not know', 'ACCOUNT_REQUIRED', 'teleport'],
        ['no action', 'ACCOUNT_REQUIRED', undefined],
    ])('answers null for %s', (_label, code, action) => {
        expect(accountRequiredKey(code, action)).toBeNull();
    });
});

describe('accountRequiredKeyFromText', () => {
    it('reads the action from an API error body', () => {
        const body = { statusCode: 403, code: 'ACCOUNT_REQUIRED', action: 'share', message: 'x' };
        expect(accountRequiredKeyFromText(JSON.stringify(body))).toBe('share');
    });

    it.each(['', 'null', '<html>', '{"code":"FORBIDDEN"}'])('answers null for %j', (text) => {
        expect(accountRequiredKeyFromText(text)).toBeNull();
    });
});

describe('accountRequiredMessageOf', () => {
    it('hands back the message of a refusal and of nothing else', () => {
        const refused = Object.assign(new Error('Sign up'), { code: 'ACCOUNT_REQUIRED' });
        expect(accountRequiredMessageOf(refused)).toBe('Sign up');
        expect(accountRequiredMessageOf(new Error('Sign up'))).toBeNull();
        expect(accountRequiredMessageOf({ code: 'ACCOUNT_REQUIRED', message: 'x' })).toBeNull();
    });
});

describe('the messages', () => {
    const files = readdirSync(MESSAGES).filter((file) => file.endsWith('.json'));

    it.each(files)('%s says every action and the way out', (file) => {
        const messages = JSON.parse(readFileSync(join(MESSAGES, file), 'utf8'));
        const required = messages.anonymousAccount.required;
        for (const key of [...ACCOUNT_REQUIRED_ACTIONS, 'save']) {
            expect(required[key], key).toEqual(expect.stringMatching(/\S/));
        }
    });
});
