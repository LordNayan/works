import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import {
    CREATE_WORK_DRAFT_STORAGE_KEY,
    type CreateWorkDraftFields,
} from '@/lib/works/create-work-draft.shared';

vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));
const createWork = vi.fn();
vi.mock('@/app/actions/dashboard', () => ({
    createWork: (...args: unknown[]) => createWork(...args),
}));

import { RepositoryWorkForm } from './RepositoryWorkForm';

function field(container: Element, name: string): Element {
    const found = container.querySelector(`[name="${name}"]`);
    if (!found) {
        throw new Error(`no field named ${name}`);
    }
    return found;
}

const TYPED: CreateWorkDraftFields = {
    repositoryUrl: 'https://github.com/ever-works/ever-works',
    name: 'Platform',
    slug: 'platform-repo',
    description: 'The platform monorepo',
    nameDirty: true,
    slugDirty: true,
    descriptionDirty: true,
};

describe('RepositoryWorkForm — fields kept across a Connect sign-in', () => {
    afterEach(() => {
        window.sessionStorage.clear();
        createWork.mockReset();
    });

    it('opens with the fields typed before the sign-in, over the URL seed', () => {
        const { container } = render(
            <RepositoryWorkForm initialRepositoryUrl="https://github.com/a/b" draft={TYPED} />,
        );

        expect(field(container, 'repositoryUrl')).toHaveValue(
            'https://github.com/ever-works/ever-works',
        );
        expect(field(container, 'name')).toHaveValue('Platform');
        expect(field(container, 'slug')).toHaveValue('platform-repo');
        expect(field(container, 'description')).toHaveValue('The platform monorepo');
    });

    it('keeps an edited name when the URL changes after the return', () => {
        const { container } = render(<RepositoryWorkForm draft={TYPED} />);

        fireEvent.change(field(container, 'repositoryUrl'), {
            target: { value: 'https://github.com/ever-works/directory-web-template' },
        });

        expect(field(container, 'name')).toHaveValue('Platform');
    });

    it('tells the page what is typed', () => {
        const onDraftChange = vi.fn();
        const { container } = render(<RepositoryWorkForm onDraftChange={onDraftChange} />);

        fireEvent.change(field(container, 'repositoryUrl'), {
            target: { value: 'https://github.com/ever-works/ever-works' },
        });

        expect(onDraftChange).toHaveBeenLastCalledWith({
            repositoryUrl: 'https://github.com/ever-works/ever-works',
            name: 'ever-works',
            slug: 'ever-works',
            description: 'ever-works/ever-works',
            nameDirty: false,
            slugDirty: false,
            descriptionDirty: false,
        });
    });

    it('forgets the kept fields once the Work is created', async () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'repository', fields: TYPED }),
        );
        createWork.mockResolvedValue({ success: true, work: { id: 'w1', slug: 'platform-repo' } });
        const { getByTestId } = render(<RepositoryWorkForm draft={TYPED} />);

        fireEvent.click(getByTestId('repository-work-submit'));

        await waitFor(() => expect(createWork).toHaveBeenCalled());
        await waitFor(() =>
            expect(window.sessionStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY)).toBeNull(),
        );
    });

    it('keeps them when the create fails', async () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'repository', fields: TYPED }),
        );
        createWork.mockResolvedValue({ success: false, error: 'Slug already taken' });
        const { getByTestId } = render(<RepositoryWorkForm draft={TYPED} />);

        fireEvent.click(getByTestId('repository-work-submit'));

        await waitFor(() => expect(createWork).toHaveBeenCalled());
        expect(window.sessionStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY)).not.toBeNull();
    });
});
