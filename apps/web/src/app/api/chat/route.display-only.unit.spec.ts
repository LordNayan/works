// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import { saveConversationMessages } from '@/lib/ai/persistence';

const agent = vi.hoisted(() => vi.fn());
const enqueue = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/cookies', () => ({ getAuthAccessCookie: async () => 'test' }));
vi.mock('@/lib/ai/agent', () => ({ runAgent: agent }));
vi.mock('@/lib/api/server-api', () => ({ serverFetch: send }));
vi.mock('@/lib/constants', () => ({ API_URL: 'https://example.test' }));
vi.mock('next/server', async (original) => ({
    ...(await original<typeof import('next/server')>()),
    after: enqueue,
}));
afterEach(() => vi.clearAllMocks());

const marker = { handling: 'urn:ever:conversation:display-only:v1' };
const receipt = { run: 'a', digest: 'a'.repeat(64), proof: 'b'.repeat(64), expiresAt: 123 };
it.each([marker, { answer: 'private', receipt }, JSON.stringify({ answer: 'private', receipt })])(
    'blocks a protected context before the web loop, attachment memory and persistence',
    async (output) => {
        const messages = [{ role: 'user', id: 'a', parts: [{ type: 'tool-result', output }] }];
        const response = await POST(
            new Request('https://example.test/api/chat', {
                method: 'POST',
                body: JSON.stringify({
                    messages,
                    attachmentIds: ['file'],
                    providerOverride: 'fleet',
                }),
            }),
        );
        expect(response.status).toBe(403);
        expect(await response.text()).not.toContain('private');
        expect(agent).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        const final = [
            { role: 'assistant', id: 'b', parts: [{ type: 'text', text: 'derived answer' }] },
        ];
        for (const data of [
            [messages, final],
            [[], messages],
        ]) {
            await saveConversationMessages({
                conversationId: 'test',
                originalMessages: data[0] as never,
                allMessages: data[1] as never,
            });
        }
        expect(send).not.toHaveBeenCalled();
    },
);
it('preserves ordinary message persistence', async () => {
    await saveConversationMessages({
        conversationId: 'ordinary',
        originalMessages: [],
        allMessages: [{ role: 'user', id: 'a', parts: [{ type: 'text', text: 'hello' }] }],
    });
    expect(send).toHaveBeenCalledTimes(1);
});
