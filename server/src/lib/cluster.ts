/**
 * Clusters are separate workspaces (one per college / drive). Every request runs in exactly one
 * cluster, kept in AsyncLocalStorage for the lifetime of the request:
 *  • admin requests   → the cluster selected in the admin UI (header `x-test-orbit-cluster`,
 *                       or `?cluster=` for plain download links); the default cluster if absent
 *  • public student   → the cluster of the link the student opened (/c/<slug>), sent the same way
 *  • signed-in student → always the student's own cluster (a header can never override it)
 *  • background jobs  → each cluster in turn (see jobs/sweeper.ts)
 * Domains, students, settings and audit entries carry the cluster; questions, papers and
 * assessments belong to it through their domain / student.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { CLUSTER_HEADER, DEFAULT_CLUSTER_ID, clusterSlugSchema } from '@test-orbit/shared';
import { notFound } from './errors.js';
import { prisma, type Tx } from './prisma.js';

export { DEFAULT_CLUSTER_ID };

export interface ClusterContext {
  id: string;
  slug: string;
  name: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      cluster?: ClusterContext;
    }
  }
}

const storage = new AsyncLocalStorage<ClusterContext>();

/** The cluster the current request / job runs in (the default cluster outside any context). */
export function currentClusterId(): string {
  return storage.getStore()?.id ?? DEFAULT_CLUSTER_ID;
}

/** Run `fn` inside a cluster (used by background jobs and tests). */
export function runInCluster<T>(clusterId: string, fn: () => T): T {
  return storage.run({ id: clusterId, slug: '', name: '' }, fn);
}

const select = { id: true, slug: true, name: true } as const;

/** The cluster named by the request (header, then `?cluster=`), the default one when none is named. */
async function clusterFromRequest(req: Request): Promise<ClusterContext> {
  const raw = req.get(CLUSTER_HEADER) ?? (typeof req.query.cluster === 'string' ? req.query.cluster : undefined);
  if (!raw) return prisma.cluster.findUniqueOrThrow({ where: { id: DEFAULT_CLUSTER_ID }, select });
  const slug = clusterSlugSchema.safeParse(raw);
  const cluster = slug.success ? await prisma.cluster.findUnique({ where: { slug: slug.data }, select }) : null;
  if (!cluster) throw notFound('This college link is not valid. Check the link you were given.', 'CLUSTER_NOT_FOUND');
  return cluster;
}

/** Middleware: run the rest of the request in the cluster the request names. */
export async function clusterFromHeader(req: Request, _res: Response, next: NextFunction) {
  const cluster = await clusterFromRequest(req);
  req.cluster = cluster;
  storage.run(cluster, next);
}

/** Run the rest of a signed-in student's request in the student's own cluster. */
export async function enterStudentCluster(studentId: string, req: Request, next: NextFunction) {
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { cluster: { select } } });
  const cluster = student?.cluster ?? (await prisma.cluster.findUniqueOrThrow({ where: { id: DEFAULT_CLUSTER_ID }, select }));
  req.cluster = cluster;
  storage.run(cluster, next);
}

/** A domain of the current cluster by its slug (slugs are unique per cluster). */
export function findClusterDomain(slug: string, tx: Tx = prisma) {
  return tx.domain.findUnique({ where: { clusterId_slug: { clusterId: currentClusterId(), slug } } });
}
