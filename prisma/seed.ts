/**
 * Idempotent reference-data seed (safe to run on every deploy):
 *  • the four assessment domains (in the default cluster, created by the clusters migration)
 *  • the default cluster's settings (only if none exist yet)
 *
 * It never creates admin accounts or passwords — see `npm run admin:bootstrap`.
 */
import { PrismaClient } from '@prisma/client';
import { DEFAULT_CLUSTER_ID, DEFAULT_SETTINGS, DOMAINS } from '@test-orbit/shared';

const prisma = new PrismaClient();

async function main() {
  for (const d of DOMAINS) {
    await prisma.domain.upsert({
      where: { clusterId_slug: { clusterId: DEFAULT_CLUSTER_ID, slug: d.slug } },
      update: { name: d.name },
      create: { clusterId: DEFAULT_CLUSTER_ID, slug: d.slug, name: d.name },
    });
  }
  const key = `cluster:${DEFAULT_CLUSTER_ID}`;
  const existing = await prisma.systemSetting.findUnique({ where: { key } });
  if (!existing) {
    await prisma.systemSetting.create({ data: { key, value: DEFAULT_SETTINGS } });
  }
  console.log(`[seed] ${DOMAINS.length} domains ensured; settings ${existing ? 'kept' : 'initialised'}`);
}

main()
  .catch((e) => {
    console.error('[seed] failed:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
