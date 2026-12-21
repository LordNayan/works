import { describe, expect, it } from 'vitest';
import { runNowBlockReason, runNowSkipMessageKey } from './agent-run-now';

describe('runNowBlockReason', () => {
    it.each(['active', 'error'] as const)('lets a %s Agent run', (status) => {
        expect(runNowBlockReason(status, false)).toBeNull();
    });

    it.each([
        ['paused', 'runReasonPaused'],
        ['draft', 'runReasonDraft'],
        ['running', 'runReasonRunning'],
        ['archived', 'runReasonArchived'],
    ] as const)('blocks a %s Agent with %s', (status, key) => {
        expect(runNowBlockReason(status, false)).toBe(key);
    });

    it('blocks an Agent whose run this button just started', () => {
        expect(runNowBlockReason('active', true)).toBe('runReasonRunning');
    });
});

describe('runNowSkipMessageKey', () => {
    it('says the runtime is busy when too many runs are in flight', () => {
        expect(runNowSkipMessageKey('concurrency-limit')).toBe('runBusy');
    });

    it('says a run is already starting otherwise', () => {
        expect(runNowSkipMessageKey('already-claimed')).toBe('runAlreadyStarting');
        expect(runNowSkipMessageKey(undefined)).toBe('runAlreadyStarting');
    });
});
