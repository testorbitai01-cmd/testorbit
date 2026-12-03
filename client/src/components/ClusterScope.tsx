import { createContext, useCallback, useContext } from 'react';
import { Outlet, useParams } from 'react-router-dom';
import { DEFAULT_CLUSTER_SLUG } from '@test-orbit/shared';
import { setStudentCluster, studentBasePath } from '@/services/cluster';

const ClusterContext = createContext(DEFAULT_CLUSTER_SLUG);

/**
 * Student pages are served at the site root (default cluster) and at /c/<slug> (a college's
 * own link). This route element tells the API layer which cluster the link belongs to,
 * before any child page fetches.
 */
export function ClusterScope() {
  const { clusterSlug } = useParams();
  const slug = clusterSlug?.toLowerCase() || DEFAULT_CLUSTER_SLUG;
  setStudentCluster(slug);
  return (
    <ClusterContext.Provider value={slug}>
      <Outlet />
    </ClusterContext.Provider>
  );
}

/** Slug of the cluster whose student link is open. */
export function useStudentCluster() {
  return useContext(ClusterContext);
}

/** Student path inside the current cluster's link: to('/register') → '/c/srm/register' (or '/register' at the root). */
export function useStudentPath() {
  const base = studentBasePath(useStudentCluster());
  return useCallback((path: string) => (path === '/' ? base || '/' : `${base}${path}`), [base]);
}
