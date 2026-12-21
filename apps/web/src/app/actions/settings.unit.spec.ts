import { beforeEach, describe, expect, it, vi } from 'vitest';

const { updatePasswordMock, getAuthFromCookieMock } = vi.hoisted(() => ({
    updatePasswordMock: vi.fn(),
    getAuthFromCookieMock: vi.fn(),
}));

vi.mock('@/lib/api/auth', () => ({
    authAPI: { updatePassword: updatePasswordMock },
}));

vi.mock('@/lib/auth', () => ({
    getAuthFromCookie: getAuthFromCookieMock,
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

vi.mock('next-intl/server', () => ({
    getTranslations: async () => (key: string) => key,
}));

import { updatePassword } from './settings';

describe('updatePassword', () => {
    beforeEach(() => {
        updatePasswordMock.mockReset();
        updatePasswordMock.mockResolvedValue(undefined);
        getAuthFromCookieMock.mockReset();
        getAuthFromCookieMock.mockResolvedValue({ userId: 'user-1' });
    });

    it('accepts a password whose only special character is an underscore, as sign-up does', async () => {
        const data = { currentPassword: 'old-password-1', newPassword: 'abcdefg_' };

        const result = await updatePassword(data);

        expect(result).toEqual({ success: true, message: 'updateSuccess' });
        expect(updatePasswordMock).toHaveBeenCalledWith(data);
    });

    it('still refuses a password with no number or special character', async () => {
        const data = { currentPassword: 'old-password-1', newPassword: 'abcdefgh' };

        const result = await updatePassword(data);

        expect(result).toEqual({ success: false, error: 'password.numberOrSpecial' });
        expect(updatePasswordMock).not.toHaveBeenCalled();
    });
});
