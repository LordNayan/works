import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import type { ItemFormData } from './AddItemForm';

const mocks = vi.hoisted(() => ({ addItem: vi.fn(), toastError: vi.fn(), toastSuccess: vi.fn() }));

vi.mock('@/app/actions/dashboard/items', () => ({ addItem: mocks.addItem }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('./AddItemForm', () => ({
    AddItemForm: ({
        formData,
        setFormData,
    }: {
        formData: ItemFormData;
        setFormData: (data: ItemFormData) => void;
    }) => (
        <button
            type="button"
            onClick={() =>
                setFormData({
                    ...formData,
                    name: 'Example tool',
                    description: 'A tool used in the example',
                    source_url: 'https://example.com',
                })
            }
        >
            fill text fields
        </button>
    ),
}));

import { AddItemModal } from './AddItemModal';

function renderModal(locale: string) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)} timeZone="UTC">
            <AddItemModal workId="work-1" categories={[]} isOpen onClose={vi.fn()} />
        </NextIntlClientProvider>,
    );
}

function submit(locale: string) {
    const label = localeMessages(locale).dashboard.workDetail.items.addModal.addItem;
    fireEvent.click(screen.getByRole('button', { name: label }));
}

describe('AddItemModal', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => cleanup());

    it('asks for a category when only the category is missing', () => {
        renderModal('de');
        fireEvent.click(screen.getByRole('button', { name: 'fill text fields' }));

        submit('de');

        expect(mocks.toastError).toHaveBeenCalledWith('Mindestens eine Kategorie auswählen');
        expect(mocks.addItem).not.toHaveBeenCalled();
    });

    it('asks for the required fields while a text field is empty', () => {
        renderModal('de');

        submit('de');

        expect(mocks.toastError).toHaveBeenCalledWith(
            'Bitte füllen Sie alle erforderlichen Felder aus',
        );
        expect(mocks.addItem).not.toHaveBeenCalled();
    });
});
