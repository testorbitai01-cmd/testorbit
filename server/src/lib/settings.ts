import { DEFAULT_SETTINGS, settingsSchema, type Settings } from '@test-orbit/shared';
import { currentClusterId } from './cluster.js';
import { prisma, type Tx } from './prisma.js';

/** Each cluster has its own settings row. */
export const settingsKey = (clusterId: string) => `cluster:${clusterId}`;
const CACHE_MS = 5000;
const cache = new Map<string, { value: Settings; at: number }>();

/** Current cluster's settings, merged over defaults and validated. Cached briefly. */
export async function getSettings(tx: Tx = prisma): Promise<Settings> {
  const key = settingsKey(currentClusterId());
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const row = await tx.systemSetting.findUnique({ where: { key } });
  let value = DEFAULT_SETTINGS;
  if (row) {
    const stored = row.value as Partial<Record<keyof Settings, object>> & { paperDefaults?: { sectionCounts?: object } };
    const parsed = settingsSchema.safeParse({
      proctoring: { ...DEFAULT_SETTINGS.proctoring, ...stored.proctoring },
      session: { ...DEFAULT_SETTINGS.session, ...stored.session },
      identityPhoto: { ...DEFAULT_SETTINGS.identityPhoto, ...stored.identityPhoto },
      results: { ...DEFAULT_SETTINGS.results, ...stored.results },
      // Absent until an admin first saves Question Paper Defaults: the initial defaults apply.
      paperDefaults: {
        ...DEFAULT_SETTINGS.paperDefaults,
        ...stored.paperDefaults,
        sectionCounts: { ...DEFAULT_SETTINGS.paperDefaults.sectionCounts, ...stored.paperDefaults?.sectionCounts },
      },
    });
    if (parsed.success) value = parsed.data;
    else console.warn('[settings] stored settings invalid, using defaults');
  }
  cache.set(key, { value, at: Date.now() });
  return value;
}

/**
 * Read-modify-write helper: locks the settings row (when it exists) and reads it uncached,
 * so two concurrent saves cannot overwrite each other's changes.
 */
export async function lockAndReadSettings(tx: Tx): Promise<Settings> {
  const key = settingsKey(currentClusterId());
  await tx.$queryRaw`SELECT key FROM "SystemSetting" WHERE key = ${key} FOR UPDATE`;
  cache.delete(key);
  return getSettings(tx);
}

export async function saveSettings(value: Settings, adminId: string | null, tx: Tx = prisma, clusterId = currentClusterId()): Promise<void> {
  const key = settingsKey(clusterId);
  await tx.systemSetting.upsert({
    where: { key },
    update: { value, updatedById: adminId },
    create: { key, value, updatedById: adminId },
  });
  cache.delete(key);
}

export function clearSettingsCache() {
  cache.clear();
}
