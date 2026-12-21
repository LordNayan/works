import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { WebsiteTemplateOption } from '@/lib/api/work';
import type { WorkBlueprintEntry } from '@/lib/api/work-templates';
import { localeNames, readLocaleBundle } from '@/lib/__tests__/locale-messages';

vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
}));

import { WorkTemplatePicker } from './WorkTemplatePicker';

/**
 * The picker lists the blueprints of the Work's own kind. A kind with no
 * chip of its own (Knowledge Base, App) used to fall back to the Website
 * chip and list Website blueprints as if they were its own.
 */

function row(
    id: string,
    repositoryName: string,
    defaultForWorkKinds: string[],
): WebsiteTemplateOption {
    return {
        id,
        name: `row ${id}`,
        description: '',
        isDefault: id === 'classic',
        sourceType: 'built_in',
        originType: 'standard',
        repositoryOwner: 'ever-works',
        repositoryName,
        defaultForWorkKinds,
    };
}

function blueprint(slug: string, chipType: string, templateRepoName: string): WorkBlueprintEntry {
    return {
        slug,
        name: `blueprint ${slug}`,
        title: slug,
        description: '',
        chipType,
        kind: chipType,
        isDefault: false,
        featured: false,
        status: 'production',
        templateRepoOwner: 'ever-works',
        templateRepoName,
        templateRef: null,
        isOrganization: false,
    };
}

const CATALOG = [
    row('classic', 'directory-web-template', ['directory', 'awesome-repo', 'default']),
    row('web', 'web-template', ['website', 'landing-page', 'blog', 'knowledge-base']),
];

const BLUEPRINTS = [
    blueprint('marketing-site', 'website', 'web-template'),
    blueprint('directory', 'directory', 'directory-web-template'),
];

function renderPicker(workKind: string | undefined, customTemplates = CATALOG) {
    return render(
        <WorkTemplatePicker
            customTemplates={customTemplates}
            blueprints={BLUEPRINTS}
            workKind={workKind}
            value=""
            onChange={vi.fn()}
        />,
    );
}

describe('WorkTemplatePicker — the Work kind’s own blueprints', () => {
    it.each(['knowledge-base', 'app'])(
        'lists no other kind’s blueprints for a %s Work and says none exist yet',
        (workKind) => {
            renderPicker(workKind);

            expect(screen.queryByTestId('work-template-chips')).not.toBeInTheDocument();
            expect(screen.queryByText('blueprint marketing-site')).not.toBeInTheDocument();
            expect(screen.queryByText('blueprint directory')).not.toBeInTheDocument();
            expect(screen.queryByText('groupBlueprints')).not.toBeInTheDocument();
            expect(screen.getByTestId('work-template-no-blueprints')).toHaveTextContent(
                'noBlueprintsForKind',
            );
        },
    );

    it('keeps the templates a Knowledge Base builds with, its default highlighted', () => {
        renderPicker('knowledge-base');

        expect(screen.getByTestId('work-template-option-classic')).toBeInTheDocument();
        expect(screen.getByTestId('work-template-option-web')).toHaveAttribute(
            'aria-selected',
            'true',
        );
    });

    it('still says no blueprints exist when a Knowledge Base has no template at all', () => {
        renderPicker('knowledge-base', []);

        expect(screen.getByTestId('work-template-no-blueprints')).toBeInTheDocument();
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it.each([
        ['website', 'blueprint marketing-site'],
        ['directory', 'blueprint directory'],
        [undefined, 'blueprint marketing-site'],
    ])('lists the blueprints of a %s Work’s own chip first', (workKind, ownBlueprint) => {
        renderPicker(workKind);

        expect(screen.getByText(ownBlueprint)).toBeInTheDocument();
        expect(screen.getByTestId('work-template-chips')).toBeInTheDocument();
        expect(screen.queryByTestId('work-template-no-blueprints')).not.toBeInTheDocument();
    });

    it.each(localeNames())('says no blueprints exist yet in %s', (locale) => {
        const bundle = readLocaleBundle(locale) as {
            dashboard?: { templateSelector?: { noBlueprintsForKind?: string } };
        };

        expect(bundle.dashboard?.templateSelector?.noBlueprintsForKind?.trim()).toBeTruthy();
    });
});
