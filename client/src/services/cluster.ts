/**
 * The cluster (college workspace) requests belong to. The server reads it from the
 * `x-test-orbit-cluster` header (see server/src/lib/cluster.ts):
 *  • admin pages  → the cluster picked in the sidebar switcher (remembered per browser)
 *  • student pages → the cluster of the link the student opened (/c/<slug>); the site root is
 *                    the default cluster. Signed-in students always stay in their own cluster.
 */
import { DEFAULT_CLUSTER_SLUG } from '@test-orbit/shared';

const ADMIN_KEY = 'test-orbit-admin-cluster';

function readStored(): string {
  try {
    return localStorage.getItem(ADMIN_KEY) || DEFAULT_CLUSTER_SLUG;
  } catch {
    return DEFAULT_CLUSTER_SLUG;
  }
}

let adminCluster = readStored();
let studentCluster = DEFAULT_CLUSTER_SLUG;

export function getAdminCluster(): string {
  return adminCluster;
}

export function setAdminCluster(slug: string): void {
  adminCluster = slug;
  try {
    localStorage.setItem(ADMIN_KEY, slug);
  } catch {
    // Private mode / blocked storage: the choice lasts for this tab only.
  }
}

export function getStudentCluster(): string {
  return studentCluster;
}

export function setStudentCluster(slug: string | undefined): void {
  studentCluster = slug || DEFAULT_CLUSTER_SLUG;
}

/** Cluster for an API path: admin routes use the admin's selection, everything else the student link's. */
export function clusterForPath(path: string): string {
  return path.startsWith('/admin') ? adminCluster : studentCluster;
}

/** Student link prefix for a cluster: the default cluster lives at the site root. */
export function studentBasePath(slug: string): string {
  return slug === DEFAULT_CLUSTER_SLUG ? '' : `/c/${slug}`;
}
