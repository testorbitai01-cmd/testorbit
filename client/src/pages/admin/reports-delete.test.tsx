import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReportsPage } from '@/pages/admin/ReportsPage';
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

const user = (role: 'ADMIN' | 'REVIEWER') => ({ id: 'a1', email: 'admin@gradtwin.com', name: 'Admin', role, mustChangePassword: false });

function renderReports(role: 'ADMIN' | 'REVIEWER' = 'ADMIN') {
  return renderWithProviders(
    <Routes>
      <Route element={<Outlet context={user(role)} />}>
        <Route path="/admin/reports" element={<ReportsPage />} />
      </Route>
    </Routes>,
    { route: '/admin/reports' },
  );
}

const summary = { sessions: 0, finalized: 0, pendingReview: 0, averageMcqScore: null, averageMcqMax: null, highestMcqScore: null, lowestMcqScore: null, averageTotalScore: null };
const base = {
  'GET /api/admin/reports': () => jsonResponse({ items: [], total: 0, page: 1, pageSize: 25, summary }),
  'GET /api/admin/students/filters': () => jsonResponse({ colleges: [], departments: [], years: [] }),
  'GET /api/admin/domains': () => jsonResponse({ items: [] }),
  'GET /api/admin/papers': () => jsonResponse({ items: [] }),
};

describe('Reports: delete all records', () => {
  it('shows what will be removed and deletes only after typing DELETE', async () => {
    const posts: unknown[] = [];
    mockFetch({
      ...base,
      'GET /api/admin/reports/delete-all/preview': () => jsonResponse({ students: 292, archivedStudents: 12, assessments: 292, running: 0 }),
      'POST /api/admin/reports/delete-all': (init) => {
        posts.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ deleted: { students: 292, assessments: 292, answers: 0, events: 0, reentryRequests: 0 } });
      },
    });
    renderReports();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete all records' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete all records' });
    expect(await within(dialog).findByText(/292 student\(s\) \(including 12 previously deleted\/archived\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/292 assessment record\(s\)/)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Delete all records' });
    expect(go).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Type DELETE to confirm/), 'DELETE');
    await userEvent.click(go);
    await waitFor(() => expect(posts).toEqual([{ confirm: 'DELETE' }]));
    expect(await screen.findByText('All records deleted')).toBeInTheDocument();
  });

  it('is not offered to reviewers', async () => {
    mockFetch(base);
    renderReports('REVIEWER');
    expect(await screen.findByText('No matching assessments')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete all records' })).toBeNull();
  });
});
