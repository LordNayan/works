import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DIRECTORY_CHAT_POSITIONS, type DirectoryChatEditor } from '@ever-works/contracts';
import { DirectoryChatSettings } from './DirectoryChatSettings';

const { getSettings, saveSettings, saved, getStatus, preview, publish, revoke } = vi.hoisted(
    () => ({
        getSettings: vi.fn(),
        saveSettings: vi.fn(),
        saved: vi.fn(),
        getStatus: vi.fn(),
        preview: vi.fn(),
        publish: vi.fn(),
        revoke: vi.fn(),
    }),
);

vi.mock('@/app/actions/dashboard/works', () => ({
    getWebsiteSettings: getSettings,
    updateWebsiteSettings: saveSettings,
}));
vi.mock('@/app/actions/dashboard/work-si', () => ({
    getWorkSi: getStatus,
    previewWorkSi: preview,
    publishWorkSi: publish,
    revokeWorkSi: revoke,
}));
vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast: { success: saved } }));

function respond(editor: Partial<DirectoryChatEditor> = {}) {
    getSettings.mockResolvedValue({
        success: true,
        data: {
            directoryChat: {
                template: 'minimal',
                workSiEndpoint: '/api/work-si/ask',
                needsReconnect: false,
                config: { connection: 'work-si', position: 'floating-right' },
                ...editor,
            },
        },
    });
}

async function open() {
    render(<DirectoryChatSettings workId="work-1" />);
    expect(getSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('title'));
    return screen.findByRole('button', { name: 'save' });
}

describe('Directory chat settings', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        respond();
        saveSettings.mockResolvedValue({ success: true });
    });

    it('requires explicit source review and preserves the same request while starting the model', async () => {
        respond({ hosted: true });
        const current = {
            revision: 0,
            origin: 'https://dir.example.com',
            model: 'Qwen/Qwen4-35B-A3B',
            profiles: [
                { id: 'pilot', label: 'Managed' },
                { id: 'own', label: 'Customer GPU' },
            ],
            requestLimit: 100,
        };
        getStatus
            .mockResolvedValueOnce(current)
            .mockResolvedValueOnce({
                ...current,
                revision: 1,
                release: { profile: 'own', sourceCount: 1, remaining: 100 },
            })
            .mockResolvedValue(current);
        preview.mockResolvedValue({
            digest: 'digest',
            sources: [
                { title: 'Clock', slug: 'clock', description: 'Time tracking' },
                { title: 'Timer', slug: 'timer', description: 'Stopwatch' },
            ],
        });
        publish
            .mockResolvedValueOnce({ status: 'pending' })
            .mockResolvedValueOnce({ status: 'ready' });
        await open();
        fireEvent.click(screen.getByText('manage'));
        fireEvent.click(await screen.findByText('review'));
        expect((await screen.findByText('activate')).closest('button')).toBeDisabled();
        fireEvent.change(screen.getByLabelText('profile'), { target: { value: 'own' } });
        fireEvent.click(screen.getByLabelText(/Clock/));
        fireEvent.click(screen.getByText('activate'));
        fireEvent.click(await screen.findByText('check'));
        await screen.findByText('published');
        expect(publish.mock.calls).toEqual(
            Array(2).fill([
                'work-1',
                { revision: 0, profile: 'own', slugs: ['clock'], digest: 'digest' },
            ]),
        );
        fireEvent.click(await screen.findByText('revoke'));
        expect(revoke).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('revokeNow'));
        await waitFor(() => expect(revoke).toHaveBeenCalledWith('work-1', 1));
        expect(saveSettings).not.toHaveBeenCalled();
    });

    it.each(DIRECTORY_CHAT_POSITIONS)(
        'saves only this Work and %s without sending the assigned URL',
        async (position) => {
            const save = await open();
            expect(save).toBeDisabled();
            fireEvent.click(screen.getByLabelText('on'));
            expect(screen.getByText('/api/work-si/ask')).toBeInTheDocument();
            fireEvent.click(screen.getByLabelText(position));
            fireEvent.click(save);
            await waitFor(() => expect(saved).toHaveBeenCalled());
            expect(saveSettings).toHaveBeenCalledWith('work-1', {
                aiChat: { enabled: true, connection: 'work-si', position },
            });
            expect(save).toBeDisabled();
        },
    );

    it('can explicitly turn inherited chat off and preserve a legacy layout', async () => {
        respond({
            template: 'classic',
            config: { connection: 'template', position: 'hero-takeover' },
        });
        const save = await open();
        fireEvent.click(screen.getByLabelText('off'));
        fireEvent.click(save);
        await waitFor(() => expect(saved).toHaveBeenCalled());
        expect(saveSettings).toHaveBeenCalledWith('work-1', {
            aiChat: { enabled: false, position: 'hero-takeover', connection: 'template' },
        });
    });

    it('blocks unassigned Work SI and unsafe endpoints, then saves a public service', async () => {
        respond({ workSiEndpoint: undefined });
        const save = await open();
        fireEvent.click(screen.getByLabelText('on'));
        expect(screen.getByText('unavailable')).toBeInTheDocument();
        expect(save).toBeDisabled();
        expect(screen.queryByRole('option', { name: 'template' })).toBeNull();
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom' } });
        const input = screen.getByRole('textbox');
        expect(screen.getByText('required')).toBeInTheDocument();
        expect(input).toHaveAttribute('aria-invalid', 'true');
        fireEvent.change(input, { target: { value: '//other?token=key' } });
        expect(screen.getByText('invalid')).toBeInTheDocument();
        expect(save).toBeDisabled();
        fireEvent.change(input, { target: { value: '' } });
        expect(screen.getByText('required')).toBeInTheDocument();
        expect(save).toBeDisabled();
        fireEvent.change(input, { target: { value: ' /api/visitor ' } });
        fireEvent.click(save);
        await waitFor(() => expect(saved).toHaveBeenCalled());
        expect(saveSettings).toHaveBeenCalledWith('work-1', {
            aiChat: {
                enabled: true,
                position: 'floating-right',
                connection: 'custom',
                endpoint: '/api/visitor',
            },
        });
    });

    it('retries failed reads without offering to overwrite settings with defaults', async () => {
        getSettings.mockResolvedValueOnce({ success: false });
        render(<DirectoryChatSettings workId="work-1" />);
        fireEvent.click(screen.getByText('title'));
        fireEvent.click(await screen.findByText('retry'));
        expect(await screen.findByText('inherit')).toBeInTheDocument();
        expect(saveSettings).not.toHaveBeenCalled();
    });

    it('can turn off a disconnected Work and retry a failed write without losing the draft', async () => {
        respond({
            workSiEndpoint: undefined,
            needsReconnect: true,
            config: { connection: 'work-si', position: 'page', enabled: true },
        });
        saveSettings.mockResolvedValueOnce({ success: false });
        const save = await open();
        expect(save).toBeDisabled();
        fireEvent.click(screen.getByLabelText('off'));
        fireEvent.click(save);
        expect(await screen.findByRole('alert')).toHaveTextContent('saveFailed');
        fireEvent.click(save);
        await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
        expect(saveSettings).toHaveBeenCalledTimes(2);
    });
});
