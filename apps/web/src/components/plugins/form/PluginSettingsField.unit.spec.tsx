import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSettingsSchemaProperty } from '@/lib/api/plugins';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { PluginSettingsField } from './PluginSettingsField';

/** Plugin descriptions name the choices by their values, as this one does. */
const SCHEMA = {
    type: 'string',
    title: 'Sub-resource policy',
    description:
        '"public-only" lets a page load assets from any public host. "allowlist" restricts every asset to the navigation allowlist.',
    enum: ['public-only', 'allowlist'],
} as PluginSettingsSchemaProperty;

function renderField(onChange: (value: unknown) => void) {
    render(
        <NextIntlClientProvider locale="en" messages={localeMessages('en')} timeZone="UTC">
            <PluginSettingsField
                name="networkPolicy"
                schema={SCHEMA}
                value="public-only"
                onChange={onChange}
            />
        </NextIntlClientProvider>,
    );
}

describe('PluginSettingsField choices', () => {
    afterEach(() => cleanup());

    it('shows each choice as its description names it and saves that value', () => {
        const onChange = vi.fn();
        renderField(onChange);

        const trigger = screen.getByRole('button', { expanded: false });
        expect(trigger).toHaveTextContent('public-only');

        fireEvent.click(trigger);
        expect(screen.getByRole('option', { name: 'public-only' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('option', { name: 'allowlist' }));

        expect(onChange).toHaveBeenCalledWith('allowlist');
    });
});
