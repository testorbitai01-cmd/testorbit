/**
 * College names as typed by students, grouped so one college appears once in filters and
 * suggestions (shared/src/college.ts decides which spellings are "the same").
 */
import { collegeKey } from '@test-orbit/shared';
import { currentClusterId } from '../../lib/cluster.js';
import { prisma, type Prisma, type Tx } from '../../lib/prisma.js';

export interface CollegeGroup {
  /** The spelling most students used (shown in lists). */
  name: string;
  students: number;
  /** Every stored spelling in the group with its student count. */
  variants: { name: string; students: number }[];
}

/** College names of the current cluster's students, one entry per college. */
export async function collegeGroups(where: Prisma.StudentWhereInput = {}, tx: Tx = prisma): Promise<CollegeGroup[]> {
  const rows = await tx.student.groupBy({ by: ['collegeName'], where: { ...where, clusterId: currentClusterId() }, _count: { _all: true } });
  const groups = new Map<string, CollegeGroup>();
  for (const r of rows) {
    const key = collegeKey(r.collegeName);
    const g = groups.get(key) ?? { name: r.collegeName, students: 0, variants: [] };
    g.students += r._count._all;
    g.variants.push({ name: r.collegeName, students: r._count._all });
    groups.set(key, g);
  }
  // Most-used spelling first; on a tie prefer normal capitalisation over ALL CAPS / all lower case.
  const mixedCase = (n: string) => (n !== n.toUpperCase() && n !== n.toLowerCase() ? 1 : 0);
  for (const g of groups.values()) {
    g.variants.sort((a, b) => b.students - a.students || mixedCase(b.name) - mixedCase(a.name) || a.name.localeCompare(b.name));
    g.name = g.variants[0]!.name;
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** Filter for a college picked in a dropdown: matches every spelling of that college. */
export async function collegeWhere(name: string | undefined): Promise<Prisma.StudentWhereInput> {
  if (!name) return {};
  const key = collegeKey(name);
  const names = await prisma.student.findMany({ where: { clusterId: currentClusterId() }, distinct: ['collegeName'], select: { collegeName: true } });
  return { collegeName: { in: names.map((n) => n.collegeName).filter((n) => collegeKey(n) === key) } };
}
