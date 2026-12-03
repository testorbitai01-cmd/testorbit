import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';

export interface ClusterRow {
  slug: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
  domains: number;
  students: number;
  questions: number;
  papers: number;
  assessments: number;
}

/** Cluster list for the admin switcher and the Clusters page. Not cluster-scoped itself. */
export const clusterKeys = { all: ['clusters'] as const };

export function useClusters() {
  return useQuery({
    queryKey: clusterKeys.all,
    queryFn: () => api.get<{ items: ClusterRow[] }>('/admin/clusters'),
    staleTime: 30_000,
  });
}
