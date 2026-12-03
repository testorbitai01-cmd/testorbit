import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLUSTER_HEADER } from '@test-orbit/shared';
import { ClusterScope } from '@/components/ClusterScope';
import { ClustersPage } from '@/pages/admin/ClustersPage';
import { LandingPage } from '@/pages/public/LandingPage';
import { api, buildUrl } from '@/services/api';
import { setAdminCluster } from '@/services/cluster';
import { jsonResponse, mockFetch, renderWithProviders } from '@/test/utils';

afterEach(() => {
  vi.unstubAllGlobals();
  setAdminCluster('default');
});

// jsdom has no modal <dialog> support; the app's Dialog component only needs these two methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

const cluster = (slug: string, name: string, extra: object = {}) => ({
  slug,
  name,
  isDefault: slug === 'default',
  createdAt: '2026-12-01T06:00:00Z',
  domains: 0,
  students: 0,
  questions: 0,
  papers: 0,
  assessments: 0,
  ...extra,
});

function renderClusters(switchCluster = vi.fn(), role: 'ADMIN' | 'REVIEWER' = 'ADMIN') {
  const ctx = { id: 'a1', email: 'admin@gradtwin.com', name: 'Admin', role, mustChangePassword: false, cluster: 'default', switchCluster };
  renderWithProviders(
    <Routes>
      <Route element={<Outlet context={ctx} />}>
        <Route path="/admin/clusters" element={<ClustersPage />} />
      </Route>
    </Routes>,
    { route: '/admin/clusters' },
  );
  return switchCluster;
}

const headerOf = (init: RequestInit | undefined) => (init?.headers as Record<string, string>)[CLUSTER_HEADER];

describe('Admin → Clusters', () => {
  it('lists every cluster with its own student link and opens one', async () => {
    mockFetch({
      'GET /api/admin/clusters': () =>
        jsonResponse({ items: [cluster('default', 'Default', { domains: 4, questions: 120 }), cluster('srm-ramapuram', 'SRM Ramapuram', { students: 25 })] }),
    });
    const switchCluster = renderClusters();
    expect(await screen.findByText('SRM Ramapuram')).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/c/srm-ramapuram`)).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/`)).toBeInTheDocument();
    // The default cluster cannot be deleted.
    expect(screen.queryByRole('button', { name: 'Delete Default' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete SRM Ramapuram' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Working in this cluster' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Open cluster' }));
    expect(switchCluster).toHaveBeenCalledWith('srm-ramapuram');
  });

  it('creates a cluster copied from the current one by default, or empty', async () => {
    const posts: unknown[] = [];
    mockFetch({
      'GET /api/admin/clusters': () => jsonResponse({ items: [cluster('default', 'Default', { domains: 4, questions: 120, papers: 2 })] }),
      'POST /api/admin/clusters': (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return jsonResponse({ slug: 'vit-chennai', name: 'VIT Chennai', copied: { domains: 4, questions: 120, papers: 2 } }, 201);
      },
    });
    renderClusters();
    await userEvent.click(await screen.findByRole('button', { name: 'Add cluster' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add cluster' });
    await userEvent.type(within(dialog).getByLabelText(/Cluster name/), 'VIT Chennai');
    expect(within(dialog).getByLabelText(/Link name/)).toHaveValue('vit-chennai');
    expect(within(dialog).getByText(/Copies 4 domain\(s\), 120 question\(s\), 2 paper\(s\) and the settings of Default/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add cluster' }));
    await waitFor(() => expect(posts).toEqual([{ name: 'VIT Chennai', slug: 'vit-chennai', copyFrom: 'default' }]));
    expect(await screen.findByText('VIT Chennai created')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add cluster' }));
    const again = await screen.findByRole('dialog', { name: 'Add cluster' });
    await userEvent.type(within(again).getByLabelText(/Cluster name/), 'Anna University');
    await userEvent.selectOptions(within(again).getByLabelText(/Start with/), '');
    expect(within(again).getByText(/An empty cluster/)).toBeInTheDocument();
    await userEvent.click(within(again).getByRole('button', { name: 'Add cluster' }));
    await waitFor(() => expect(posts[1]).toEqual({ name: 'Anna University', slug: 'anna-university', copyFrom: '' }));
  });

  it('deletes a cluster only after typing DELETE', async () => {
    const deletes: unknown[] = [];
    mockFetch({
      'GET /api/admin/clusters': () => jsonResponse({ items: [cluster('default', 'Default'), cluster('srm-ramapuram', 'SRM Ramapuram')] }),
      'GET /api/admin/clusters/srm-ramapuram/delete-preview': () =>
        jsonResponse({ name: 'SRM Ramapuram', students: 25, assessments: 25, runningAssessments: [], papers: 2, questions: 120, domains: 4 }),
      'DELETE /api/admin/clusters/srm-ramapuram': (init) => {
        deletes.push(JSON.parse(String(init?.body)));
        return jsonResponse({ deleted: {} });
      },
    });
    renderClusters();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete SRM Ramapuram' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete SRM Ramapuram?' });
    expect(await within(dialog).findByText(/25 student\(s\) with their 25 assessment\(s\)/)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Delete cluster' });
    expect(go).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Type DELETE to confirm/), 'DELETE');
    await userEvent.click(go);
    await waitFor(() => expect(deletes).toEqual([{ confirm: 'DELETE' }]));
  });

  it('reviewers see the clusters but cannot add, rename or delete them', async () => {
    mockFetch({ 'GET /api/admin/clusters': () => jsonResponse({ items: [cluster('default', 'Default'), cluster('srm-ramapuram', 'SRM Ramapuram')] }) });
    renderClusters(vi.fn(), 'REVIEWER');
    expect(await screen.findByText('SRM Ramapuram')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add cluster' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete SRM Ramapuram' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rename SRM Ramapuram' })).toBeNull();
  });
});

describe('cluster header on API requests', () => {
  it('admin requests carry the selected cluster; CSV links name it in the URL', async () => {
    const fetchMock = mockFetch({ 'GET /api/admin/domains': () => jsonResponse({ items: [] }) });
    setAdminCluster('srm-ramapuram');
    await api.get('/admin/domains');
    expect(headerOf(fetchMock.mock.calls[0]![1])).toBe('srm-ramapuram');
    expect(buildUrl('/admin/reports/export.csv', { domain: 'ai-ml' })).toBe('/api/admin/reports/export.csv?domain=ai-ml&cluster=srm-ramapuram');
  });
});

describe('student college links', () => {
  function renderStudent(route: string) {
    return renderWithProviders(
      <Routes>
        <Route path="/" element={<ClusterScope />}>
          <Route index element={<LandingPage />} />
        </Route>
        <Route path="/c/:clusterSlug" element={<ClusterScope />}>
          <Route index element={<LandingPage />} />
        </Route>
      </Routes>,
      { route },
    );
  }

  it('/c/<slug> loads that college’s domains, shows its name and keeps links inside the college link', async () => {
    const fetchMock = mockFetch({
      'GET /api/students/domains': (init) =>
        headerOf(init) === 'srm-ramapuram'
          ? jsonResponse({ cluster: { slug: 'srm-ramapuram', name: 'SRM Ramapuram' }, domains: [{ slug: 'ai-ml', name: 'AI/ML (SRM)' }] })
          : jsonResponse({ cluster: { slug: 'default', name: 'Default' }, domains: [{ slug: 'ai-ml', name: 'AI/ML' }] }),
      'GET /api/students/me': () => jsonResponse({ error: { code: 'STUDENT_UNAUTHENTICATED', message: 'Sign in' } }, 401),
    });
    renderStudent('/c/srm-ramapuram');
    expect(await screen.findByText('AI/ML (SRM)')).toBeInTheDocument();
    expect(screen.getByText('SRM Ramapuram')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Register for assessment/ })).toHaveAttribute('href', '/c/srm-ramapuram/register');
    expect(screen.getByRole('link', { name: /Check your session status/ })).toHaveAttribute('href', '/c/srm-ramapuram/session-status');
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).startsWith('/api/students/domains') && headerOf(init) === 'srm-ramapuram')).toBe(true);
  });

  it('the site root is the default cluster, with links at the root', async () => {
    mockFetch({
      'GET /api/students/domains': () => jsonResponse({ cluster: { slug: 'default', name: 'Default' }, domains: [{ slug: 'ai-ml', name: 'AI/ML' }] }),
      'GET /api/students/me': () => jsonResponse({ error: { code: 'STUDENT_UNAUTHENTICATED', message: 'Sign in' } }, 401),
    });
    renderStudent('/');
    expect(await screen.findByText('AI/ML')).toBeInTheDocument();
    expect(screen.queryByText('Default')).toBeNull();
    expect(screen.getByRole('link', { name: /Register for assessment/ })).toHaveAttribute('href', '/register');
  });

  it('an unknown college link says so', async () => {
    mockFetch({
      'GET /api/students/domains': () => jsonResponse({ error: { code: 'CLUSTER_NOT_FOUND', message: 'This college link is not valid. Check the link you were given.' } }, 404),
      'GET /api/students/me': () => jsonResponse({ error: { code: 'STUDENT_UNAUTHENTICATED', message: 'Sign in' } }, 401),
    });
    renderStudent('/c/nope');
    expect(await screen.findByText('This college link is not valid. Check the link you were given.')).toBeInTheDocument();
  });
});
