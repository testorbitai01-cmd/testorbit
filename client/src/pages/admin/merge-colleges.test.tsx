import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MergeCollegesDialog } from '@/pages/admin/components/MergeCollegesDialog';
import { jsonResponse, mockFetch, renderWithProviders } from '@/test/utils';

afterEach(() => vi.unstubAllGlobals());

// jsdom has no modal <dialog> support; the app's Dialog component only needs these two methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

const groups = {
  items: [
    { name: 'SATHYABAMA COLLEGE', students: 3, variants: [{ name: 'SATHYABAMA COLLEGE', students: 3 }] },
    {
      name: 'Sathyabama College of Engineering and Technology',
      students: 12,
      variants: [
        { name: 'Sathyabama College of Engineering and Technology', students: 8 },
        { name: 'SATHYABAMA COLLEGE OF ENGINEERING AND TECHNOLOGY', students: 4 },
      ],
    },
    { name: 'SRM Institute of Science and Technology', students: 40, variants: [{ name: 'SRM Institute of Science and Technology', students: 40 }] },
  ],
};

describe('Merge college names', () => {
  it('searches, selects every spelling of a college, suggests the most used name and merges', async () => {
    const posts: unknown[] = [];
    mockFetch({
      'GET /api/admin/students/colleges': () => jsonResponse(groups),
      'POST /api/admin/students/colleges/merge': (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return jsonResponse({ into: 'Sathyabama College of Engineering and Technology', students: 15 });
      },
    });
    const onDone = vi.fn();
    renderWithProviders(<MergeCollegesDialog open onClose={() => undefined} onDone={onDone} />);
    const dialog = await screen.findByRole('dialog', { name: 'Merge college names' });
    expect(await within(dialog).findByText(/Also typed as: SATHYABAMA COLLEGE OF ENGINEERING AND TECHNOLOGY/)).toBeInTheDocument();

    await userEvent.type(within(dialog).getByPlaceholderText(/Search/), 'sathyabama');
    expect(within(dialog).queryByText('SRM Institute of Science and Technology')).toBeNull();
    const merge = within(dialog).getByRole('button', { name: 'Merge' });
    expect(merge).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select all shown' }));

    expect(within(dialog).getByLabelText(/Name to keep/)).toHaveValue('Sathyabama College of Engineering and Technology');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge 3 spellings (15 students)' }));
    await waitFor(() =>
      expect(posts).toEqual([
        {
          from: ['SATHYABAMA COLLEGE', 'Sathyabama College of Engineering and Technology', 'SATHYABAMA COLLEGE OF ENGINEERING AND TECHNOLOGY'],
          into: 'Sathyabama College of Engineering and Technology',
        },
      ]),
    );
    expect(onDone).toHaveBeenCalled();
  });

  it('lets the admin type a different final name', async () => {
    const posts: { into: string }[] = [];
    mockFetch({
      'GET /api/admin/students/colleges': () => jsonResponse(groups),
      'POST /api/admin/students/colleges/merge': (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return jsonResponse({ into: 'Sathyabama Institute of Science and Technology', students: 15 });
      },
    });
    renderWithProviders(<MergeCollegesDialog open onClose={() => undefined} onDone={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Merge college names' });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /^SATHYABAMA COLLEGE ·/ }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Sathyabama College of Engineering and Technology ·/ }));
    const name = within(dialog).getByLabelText(/Name to keep/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Sathyabama Institute of Science and Technology');
    await userEvent.click(within(dialog).getByRole('button', { name: /^Merge 3 spellings/ }));
    await waitFor(() => expect(posts[0]?.into).toBe('Sathyabama Institute of Science and Technology'));
  });
});
