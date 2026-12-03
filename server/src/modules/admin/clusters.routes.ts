/**
 * Clusters (Admin → Clusters): one workspace per college / drive. Each has its own domains,
 * questions, papers, students, assessments, reports, audit trail and settings, and its own
 * student link /c/<slug>. A new cluster can start empty or copy the domains, questions, papers
 * and settings of an existing cluster (never its students or results).
 */
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { BULK_DELETE_CONFIRMATION, DEFAULT_CLUSTER_ID, DEFAULT_SETTINGS, clusterCreateSchema, clusterSlugSchema, clusterUpdateSchema, slugify } from '@test-orbit/shared';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { runInCluster } from '../../lib/cluster.js';
import { badRequest, conflict, notFound, unprocessable } from '../../lib/errors.js';
import { Prisma, prisma, type Tx } from '../../lib/prisma.js';
import { getSettings, saveSettings, settingsKey } from '../../lib/settings.js';
import { photoStorage } from '../../lib/storage.js';
import { requireRole } from '../../middleware/auth.js';
import { purgeStudent } from './studentAdmin.service.js';

export const clustersRouter = Router();

const slugParam = z.object({ slug: clusterSlugSchema });
const newId = () => randomUUID().replace(/-/g, '');

/**
 * Every cluster with its usage counts (all admins: the cluster switcher needs it). Mounted ahead of
 * the cluster check (routes.ts), so it still loads when the browser remembers a cluster that has
 * since been deleted, and the admin UI can fall back to the default cluster.
 */
export async function listClusters(_req: Request, res: Response) {
  const clusters = await prisma.cluster.findMany({
    include: { _count: { select: { domains: true, students: { where: { archivedAt: null } } } } },
    orderBy: [{ createdAt: 'asc' }],
  });
  const [questions, papers, assessments] = await Promise.all([
    prisma.$queryRaw<{ clusterId: string; n: number }[]>`
      SELECT d."clusterId", COUNT(*)::int AS n FROM "Question" q JOIN "Domain" d ON d.id = q."domainId" WHERE q."archivedAt" IS NULL GROUP BY 1`,
    prisma.$queryRaw<{ clusterId: string; n: number }[]>`
      SELECT d."clusterId", COUNT(*)::int AS n FROM "QuestionPaper" p JOIN "Domain" d ON d.id = p."domainId" GROUP BY 1`,
    prisma.$queryRaw<{ clusterId: string; n: number }[]>`
      SELECT s."clusterId", COUNT(*)::int AS n FROM "AssessmentSession" a JOIN "Student" s ON s.id = a."studentId" GROUP BY 1`,
  ]);
  const count = (rows: { clusterId: string; n: number }[], id: string) => rows.find((r) => r.clusterId === id)?.n ?? 0;
  res.json({
    items: clusters.map((c) => ({
      slug: c.slug,
      name: c.name,
      isDefault: c.id === DEFAULT_CLUSTER_ID,
      createdAt: c.createdAt,
      domains: c._count.domains,
      students: c._count.students,
      questions: count(questions, c.id),
      papers: count(papers, c.id),
      assessments: count(assessments, c.id),
    })),
  });
}
clustersRouter.get('/', listClusters);

async function assertNameAvailable(name: string, exceptId?: string) {
  const clash = await prisma.cluster.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (clash) throw conflict(`A cluster named "${clash.name}" already exists.`, { fieldErrors: { name: 'Already exists' } }, 'CLUSTER_EXISTS');
}

/**
 * Copy the domains, questions (with options), papers (with sections) and settings of `fromId`
 * into the new cluster `toId`. Archived questions, students and assessment history are not copied.
 * Each copy is independent: editing or deleting it never affects the source cluster.
 */
async function copyClusterContent(fromId: string, toId: string, adminId: string, tx: Tx) {
  const domains = await tx.domain.findMany({ where: { clusterId: fromId } });
  const domainMap = new Map<string, string>();
  for (const d of domains) {
    const id = newId();
    domainMap.set(d.id, id);
    await tx.domain.create({ data: { id, clusterId: toId, slug: d.slug, name: d.name, isActive: d.isActive } });
  }
  const oldDomainIds = [...domainMap.keys()];

  const questions = await tx.question.findMany({ where: { domainId: { in: oldDomainIds }, archivedAt: null }, include: { options: true, testCases: true } });
  const questionRows: Prisma.QuestionCreateManyInput[] = [];
  const optionRows: Prisma.QuestionOptionCreateManyInput[] = [];
  const testCaseRows: Prisma.QuestionTestCaseCreateManyInput[] = [];
  for (const q of questions) {
    const id = newId();
    questionRows.push({
      id,
      domainId: domainMap.get(q.domainId)!,
      section: q.section,
      type: q.type,
      text: q.text,
      marks: q.marks,
      negativeMarks: q.negativeMarks,
      difficulty: q.difficulty,
      explanation: q.explanation,
      isActive: q.isActive,
      externalRef: q.externalRef,
      contentHash: q.contentHash,
      createdById: adminId,
      // Coding questions: languages, starter code, limits and test cases come along.
      codeLanguages: q.codeLanguages,
      starterCode: q.starterCode ?? Prisma.JsonNull,
      sqlSetup: q.sqlSetup,
      timeLimitSeconds: q.timeLimitSeconds,
      memoryLimitMb: q.memoryLimitMb,
      outputMatch: q.outputMatch,
    });
    for (const o of q.options) optionRows.push({ id: newId(), questionId: id, text: o.text, isCorrect: o.isCorrect, position: o.position });
    for (const t of q.testCases) {
      testCaseRows.push({ id: newId(), questionId: id, position: t.position, input: t.input, expectedOutput: t.expectedOutput, isSample: t.isSample, weight: t.weight });
    }
  }
  // Chunked bulk inserts keep large banks fast without hitting parameter limits.
  for (let i = 0; i < questionRows.length; i += 1000) await tx.question.createMany({ data: questionRows.slice(i, i + 1000) });
  for (let i = 0; i < optionRows.length; i += 2000) await tx.questionOption.createMany({ data: optionRows.slice(i, i + 2000) });
  for (let i = 0; i < testCaseRows.length; i += 1000) await tx.questionTestCase.createMany({ data: testCaseRows.slice(i, i + 1000) });

  const papers = await tx.questionPaper.findMany({ where: { domainId: { in: oldDomainIds } }, include: { sections: true } });
  for (const p of papers) {
    await tx.questionPaper.create({
      data: {
        name: p.name,
        description: p.description,
        domainId: domainMap.get(p.domainId)!,
        durationMinutes: p.durationMinutes,
        shuffleOptions: p.shuffleOptions,
        negativeMarkingEnabled: p.negativeMarkingEnabled,
        isActive: p.isActive,
        createdById: adminId,
        sections: {
          create: p.sections.map((s) => ({
            key: s.key,
            title: s.title,
            position: s.position,
            questionCount: s.questionCount,
            marksPerQuestion: s.marksPerQuestion,
            negativeMarksPerQuestion: s.negativeMarksPerQuestion,
          })),
        },
      },
    });
  }

  const settings = await runInCluster(fromId, () => getSettings(tx));
  await saveSettings(settings, adminId, tx, toId);
  return { domains: domains.length, questions: questions.length, papers: papers.length };
}

/** Create a cluster, empty or as a copy of another cluster's domains, questions, papers and settings. */
clustersRouter.post('/', requireRole('ADMIN'), async (req, res) => {
  const input = clusterCreateSchema.parse(req.body);
  const slug = input.slug ?? slugify(input.name);
  if (!slug || slug.length < 2) throw unprocessable('Enter a name with letters or digits', { fieldErrors: { name: 'Needs letters or digits' } });
  await assertNameAvailable(input.name);
  if (await prisma.cluster.findUnique({ where: { slug } })) {
    throw conflict(`The link name "${slug}" is already used by another cluster. Choose a different name or link name.`, { fieldErrors: { slug: 'Already exists' } }, 'CLUSTER_EXISTS');
  }
  const source = input.copyFrom ? await prisma.cluster.findUnique({ where: { slug: input.copyFrom } }) : null;
  if (input.copyFrom && !source) throw unprocessable('The cluster to copy from does not exist', { fieldErrors: { copyFrom: 'Select a valid cluster' } });
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const cluster = await tx.cluster.create({ data: { slug, name: input.name } });
        let copied = { domains: 0, questions: 0, papers: 0 };
        if (source) copied = await copyClusterContent(source.id, cluster.id, req.admin!.id, tx);
        else await saveSettings(DEFAULT_SETTINGS, req.admin!.id, tx, cluster.id);
        await audit(
          req,
          { action: 'CLUSTER_CREATED', entityType: 'Cluster', entityId: cluster.id, details: { slug, name: input.name, copiedFrom: source?.slug ?? null, ...copied }, clusterId: cluster.id },
          tx,
        );
        return { cluster, copied };
      },
      { timeout: 300_000, maxWait: 10_000 },
    );
    res.status(201).json({ slug: result.cluster.slug, name: result.cluster.name, copied: result.copied });
  } catch (e) {
    // Concurrent create with the same name/slug: the unique constraints win.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw conflict('A cluster with this name or link name already exists.', undefined, 'CLUSTER_EXISTS');
    throw e;
  }
});

/** Rename a cluster. The link name (slug) never changes, so links already shared keep working. */
clustersRouter.patch('/:slug', requireRole('ADMIN'), async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  const input = clusterUpdateSchema.parse(req.body);
  const current = await prisma.cluster.findUnique({ where: { slug } });
  if (!current) throw notFound('Cluster not found');
  await assertNameAvailable(input.name, current.id);
  const c = await prisma.cluster.update({ where: { id: current.id }, data: { name: input.name } });
  if (c.name !== current.name) {
    await audit(req, { action: 'CLUSTER_RENAMED', entityType: 'Cluster', entityId: c.id, details: { slug, from: current.name, to: c.name }, clusterId: c.id });
  }
  res.json({ slug: c.slug, name: c.name });
});

/** Everything "Delete cluster" would remove, for the confirmation dialog. */
async function clusterDeletionScope(clusterId: string, tx: Tx = prisma) {
  const inDomain = { domain: { clusterId } };
  const [students, assessments, running, papers, questions, domains] = await Promise.all([
    tx.student.count({ where: { clusterId } }),
    tx.assessmentSession.count({ where: { student: { clusterId } } }),
    tx.assessmentSession.findMany({
      where: { status: { in: ['IN_PROGRESS', 'CREATED'] }, student: { clusterId } },
      select: { student: { select: { fullName: true, registrationNumber: true } } },
    }),
    tx.questionPaper.count({ where: inDomain }),
    tx.question.count({ where: inDomain }),
    tx.domain.count({ where: { clusterId } }),
  ]);
  return { students, assessments, runningAssessments: running.map((r) => r.student), papers, questions, domains };
}

clustersRouter.get('/:slug/delete-preview', requireRole('ADMIN'), async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  const c = await prisma.cluster.findUnique({ where: { slug } });
  if (!c) throw notFound('Cluster not found');
  res.json({ slug, name: c.name, isDefault: c.id === DEFAULT_CLUSTER_ID, ...(await clusterDeletionScope(c.id)) });
});

/**
 * Permanently delete a cluster and everything in it (students with their assessments, papers,
 * questions, domains and settings). The default cluster cannot be deleted. Requires the typed
 * confirmation "DELETE"; refused while one of its students is taking an assessment. Audit logs are kept.
 */
clustersRouter.delete('/:slug', requireRole('ADMIN'), async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  z.object({ confirm: z.literal(BULK_DELETE_CONFIRMATION, { error: `Type ${BULK_DELETE_CONFIRMATION} to confirm` }) }).parse(req.body ?? {});
  const result = await prisma.$transaction(
    async (tx) => {
      const c = await tx.cluster.findUnique({ where: { slug } });
      if (!c) throw notFound('Cluster not found');
      if (c.id === DEFAULT_CLUSTER_ID) throw badRequest('The default cluster cannot be deleted.', undefined, 'CLUSTER_DEFAULT');
      await tx.$queryRaw`SELECT id FROM "Cluster" WHERE id = ${c.id} FOR UPDATE`;
      const scope = await clusterDeletionScope(c.id, tx);
      if (scope.runningAssessments.length) {
        throw conflict(
          `"${c.name}" cannot be deleted right now: ${scope.runningAssessments.map((s) => `${s.fullName} (${s.registrationNumber})`).join(', ')} ${scope.runningAssessments.length === 1 ? 'is' : 'are'} taking an assessment. Try again when it is submitted or paused.`,
          { runningAssessments: scope.runningAssessments },
          'CLUSTER_ASSESSMENT_RUNNING',
        );
      }
      // Students first (same path as "delete student with history"), then papers, questions and domains.
      const photoKeys: string[] = [];
      for (const st of await tx.student.findMany({ where: { clusterId: c.id }, select: { id: true } })) photoKeys.push(...(await purgeStudent(st.id, tx)).photoKeys);
      await tx.assessmentSession.deleteMany({ where: { paper: { domain: { clusterId: c.id } } } });
      await tx.questionPaper.deleteMany({ where: { domain: { clusterId: c.id } } }); // sections cascade
      await tx.question.deleteMany({ where: { domain: { clusterId: c.id } } }); // options cascade
      await tx.domain.deleteMany({ where: { clusterId: c.id } });
      await tx.systemSetting.deleteMany({ where: { key: settingsKey(c.id) } });
      await tx.cluster.delete({ where: { id: c.id } });
      const { runningAssessments: _running, ...removed } = scope;
      await audit(req, { action: 'CLUSTER_DELETED', entityType: 'Cluster', entityId: c.id, details: { slug, name: c.name, ...removed } }, tx);
      return { photoKeys, scope };
    },
    { timeout: 300_000, maxWait: 10_000 },
  );
  await Promise.allSettled(result.photoKeys.map((k) => photoStorage.delete(k)));
  const { runningAssessments: _running, ...deleted } = result.scope;
  res.json({ deleted });
});
