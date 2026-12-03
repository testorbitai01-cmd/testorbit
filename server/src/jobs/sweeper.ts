/**
 * Background jobs (in-process; every replica runs them — session rows are claimed with
 * SKIP LOCKED, so replicas never block each other or live student requests):
 *  • every 15 s — stamp the platform clock (outage detection, lib/platformClock.ts); a separate
 *                 job so a slow sweep can never look like an outage
 *  • every 15 s — expire sessions past their deadline and interrupt sessions whose
 *                 heartbeat stopped, even if the student never comes back
 *  • every 5 s — mark finished coding answers against their test cases (code runner)
 *  • every 10 min — purge expired auth sessions
 *  • hourly — delete identity photos past their retention date
 *
 * Every transition goes through the same locked lifecycle functions used by
 * request handlers, so a sweep racing a student request is safe.
 */
import { auditSystem } from '../lib/audit.js';
import { currentClusterId, runInCluster } from '../lib/cluster.js';
import { STAMP_INTERVAL_MS, getPlatformClock, heartbeatFloor, stampPlatformClock } from '../lib/platformClock.js';
import { prisma } from '../lib/prisma.js';
import { purgeExpiredSessions } from '../lib/sessions.js';
import { getSettings } from '../lib/settings.js';
import { photoStorage } from '../lib/storage.js';
import { applyTimeRules, tryLockSession } from '../modules/assessment/lifecycle.js';
import { gradePendingCode } from '../modules/coding/grading.js';

const timers: NodeJS.Timeout[] = [];

/** Sweep every cluster with that cluster's own timing settings. */
export async function sweepSessions(now = new Date()): Promise<number> {
  let changed = 0;
  for (const { id } of await prisma.cluster.findMany({ select: { id: true } })) {
    changed += await runInCluster(id, () => sweepClusterSessions(now));
  }
  return changed;
}

async function sweepClusterSessions(now: Date): Promise<number> {
  const settings = await getSettings();
  const heartbeatCutoff = new Date(now.getTime() - settings.session.heartbeatTimeoutSeconds * 1000);
  const deadlineCutoff = new Date(now.getTime() - settings.session.answerGraceSeconds * 1000);
  // Right after a platform outage no heartbeat can be stale yet: only look for expired deadlines
  // (applyTimeRules enforces the same floor; this just avoids locking every session each tick).
  const floor = heartbeatFloor(await getPlatformClock(), now);
  const heartbeatsCount = !floor || floor.getTime() <= heartbeatCutoff.getTime();
  const due = await prisma.assessmentSession.findMany({
    where: {
      status: 'IN_PROGRESS',
      student: { clusterId: currentClusterId() },
      OR: [{ deadlineAt: { lt: deadlineCutoff } }, ...(heartbeatsCount ? [{ lastHeartbeatAt: { lt: heartbeatCutoff } }] : [])],
    },
    select: { id: true },
    take: 200,
  });
  let changed = 0;
  for (const { id } of due) {
    try {
      await prisma.$transaction(async (tx) => {
        // Skip rows a live request (or another replica's sweep) is holding; the next tick retries.
        const s = await tryLockSession(tx, id);
        if (!s) return;
        const after = await applyTimeRules(tx, s, settings, now);
        if (after.status !== s.status) changed += 1;
      });
    } catch (e) {
      console.error(`[sweeper] session ${id}:`, (e as Error).message);
    }
  }
  return changed;
}

export async function purgeExpiredPhotos(now = new Date()): Promise<number> {
  const expired = await prisma.identityPhoto.findMany({
    where: { deletedAt: null, retentionUntil: { lt: now } },
    select: { id: true, storageKey: true, studentId: true, student: { select: { clusterId: true } } },
    take: 500,
  });
  const perCluster = new Map<string, number>();
  for (const p of expired) {
    await photoStorage.delete(p.storageKey).catch(() => undefined);
    await prisma.identityPhoto.update({ where: { id: p.id }, data: { deletedAt: now } });
    perCluster.set(p.student.clusterId, (perCluster.get(p.student.clusterId) ?? 0) + 1);
  }
  // One audit entry per cluster, in that cluster's audit log.
  for (const [clusterId, count] of perCluster) {
    await runInCluster(clusterId, () => auditSystem({ action: 'IDENTITY_PHOTOS_PURGED', entityType: 'IdentityPhoto', details: { count, reason: 'retention period ended' } }));
  }
  return expired.length;
}

function every(ms: number, task: () => Promise<unknown>, name: string) {
  let running = false;
  const t = setInterval(() => {
    if (running) return;
    running = true;
    task()
      .catch((e) => console.error(`[jobs] ${name} failed:`, (e as Error).message))
      .finally(() => {
        running = false;
      });
  }, ms);
  t.unref();
  timers.push(t);
}

/** Stamp the platform clock and log when it detects the end of an outage. */
async function stampAndReport(): Promise<void> {
  const now = new Date();
  const clock = await stampPlatformClock(now);
  if (clock?.resumedAt?.getTime() === now.getTime()) {
    console.warn('[jobs] platform outage detected; heartbeat timeouts restart from now (no mass interruption)');
  }
}

export function startBackgroundJobs(): void {
  // Stamp immediately: after a restart this closes the outage window before the first sweep.
  void stampAndReport().catch((e) => console.error('[jobs] platform clock failed:', (e as Error).message));
  every(STAMP_INTERVAL_MS, stampAndReport, 'platform clock');
  every(15_000, () => sweepSessions(), 'session sweep');
  every(5_000, () => gradePendingCode(), 'coding auto-evaluation');
  every(10 * 60_000, () => purgeExpiredSessions(), 'auth session purge');
  every(60 * 60_000, () => purgeExpiredPhotos(), 'photo retention purge');
}

export function stopBackgroundJobs(): void {
  timers.splice(0).forEach(clearInterval);
}
