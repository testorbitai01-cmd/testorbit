import { CLUSTER_HEADER, CSRF_HEADER, DEFAULT_CLUSTER_ID, type RegistrationInput } from '@test-orbit/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { sweepSessions } from '../src/jobs/sweeper.js';
import { prisma } from '../src/lib/prisma.js';
import { clearSettingsCache } from '../src/lib/settings.js';
import {
  adminAgent,
  completeDeviceCheck,
  createPaper,
  domainKey,
  newAgent,
  post,
  registrationPayload,
  resetDb,
  seedQuestions,
  type Agent,
} from './helpers.js';

beforeEach(resetDb);

/** Admin request inside a cluster (as the admin UI's cluster switcher sends it). */
const inCluster = (agent: Agent, slug: string) => ({
  get: (url: string) => agent.get(url).set(CLUSTER_HEADER, slug),
  post: (url: string, body: object = {}) => agent.post(url).set(CSRF_HEADER, '1').set(CLUSTER_HEADER, slug).send(body),
  patch: (url: string, body: object = {}) => agent.patch(url).set(CSRF_HEADER, '1').set(CLUSTER_HEADER, slug).send(body),
  put: (url: string, body: object = {}) => agent.put(url).set(CSRF_HEADER, '1').set(CLUSTER_HEADER, slug).send(body),
  delete: (url: string, body: object = {}) => agent.delete(url).set(CSRF_HEADER, '1').set(CLUSTER_HEADER, slug).send(body),
});

/** A student registering through a cluster's own link (/c/<slug>). */
async function registerIn(slug: string, overrides: Partial<RegistrationInput> = {}) {
  const agent = newAgent();
  const res = await agent.post('/api/students/register').set(CSRF_HEADER, '1').set(CLUSTER_HEADER, slug).send(registrationPayload(overrides));
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, studentId: res.body.student.id as string };
}

async function createCluster(admin: Agent, name: string, copyFrom?: string) {
  const res = await post(admin, '/api/admin/clusters', { name, ...(copyFrom ? { copyFrom } : {}) });
  if (res.status !== 201) throw new Error(`cluster create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { slug: string; name: string; copied: { domains: number; questions: number; papers: number } };
}

const clusterId = async (slug: string) => (await prisma.cluster.findUniqueOrThrow({ where: { slug } })).id;

describe('clusters', () => {
  let admin: Agent;
  beforeEach(async () => {
    admin = await adminAgent();
  });

  it('existing data lives in the Default cluster, which is used when no cluster is named', async () => {
    const list = (await admin.get('/api/admin/clusters')).body.items;
    expect(list).toEqual([expect.objectContaining({ slug: 'default', name: 'Default', isDefault: true, domains: 4 })]);
    const domains = (await admin.get('/api/admin/domains')).body.items.map((d: { slug: string }) => d.slug);
    expect(domains).toEqual(['ai-ml', 'data-analytics', 'full-stack-java', 'full-stack-python']);
    expect((await newAgent().get('/api/students/domains')).body.cluster).toEqual({ slug: 'default', name: 'Default' });
  });

  it('a new empty cluster has its own domains, questions, papers, students and settings, isolated from the others', async () => {
    const srm = await createCluster(admin, 'SRM Ramapuram');
    expect(srm).toMatchObject({ slug: 'srm-ramapuram', copied: { domains: 0, questions: 0, papers: 0 } });
    const a = inCluster(admin, 'srm-ramapuram');

    // Empty to start with; the Default cluster is untouched.
    expect((await a.get('/api/admin/domains')).body.items).toEqual([]);
    expect((await a.get('/api/admin/questions')).body.total).toBe(0);
    expect((await a.get('/api/admin/papers')).body.items).toEqual([]);
    expect((await admin.get('/api/admin/domains')).body.items).toHaveLength(4);

    // Its own domain with the same name as one in Default is allowed.
    expect((await a.post('/api/admin/domains', { name: 'AI/ML' })).status).toBe(201);
    await seedQuestions('ai-ml', { A: { mcq: 3 } }, { clusterId: await clusterId('srm-ramapuram') });
    await createPaper('ai-ml', { A: 2 }, { clusterId: await clusterId('srm-ramapuram'), name: 'SRM paper' });
    expect((await a.get('/api/admin/questions')).body.total).toBe(3);
    expect((await admin.get('/api/admin/questions')).body.total).toBe(0);
    expect((await a.get('/api/admin/papers')).body.items.map((p: { name: string }) => p.name)).toEqual(['SRM paper']);
    expect((await admin.get('/api/admin/papers')).body.items).toEqual([]);

    // Students register through the cluster's link; the same registration number may exist in another cluster.
    const srmStudent = await registerIn('srm-ramapuram', { registrationNumber: 'E0121007', mobileNumber: '9000000001', collegeEmail: 'a@srm.edu', personalEmail: 'a@gmail.com' });
    const defaultStudent = await registerIn('default', { registrationNumber: 'E0121007', mobileNumber: '9000000001', collegeEmail: 'a@srm.edu', personalEmail: 'a@gmail.com' });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: srmStudent.studentId } })).clusterId).toBe(await clusterId('srm-ramapuram'));
    expect((await prisma.student.findUniqueOrThrow({ where: { id: defaultStudent.studentId } })).clusterId).toBe(DEFAULT_CLUSTER_ID);
    expect((await a.get('/api/admin/students')).body.items.map((s: { id: string }) => s.id)).toEqual([srmStudent.studentId]);
    expect((await admin.get('/api/admin/students')).body.items.map((s: { id: string }) => s.id)).toEqual([defaultStudent.studentId]);
    expect((await a.get('/api/admin/dashboard')).body.cards.totalStudents).toBe(1);

    // A duplicate inside the same cluster is still refused.
    const dup = await newAgent()
      .post('/api/students/register')
      .set(CSRF_HEADER, '1')
      .set(CLUSTER_HEADER, 'srm-ramapuram')
      .send(registrationPayload({ registrationNumber: 'E0121007' }));
    expect(dup.status).toBe(409);

    // Settings are per cluster.
    const s = (await a.get('/api/admin/settings')).body.settings;
    s.session.heartbeatTimeoutSeconds = 600;
    expect((await a.put('/api/admin/settings', s)).status).toBe(200);
    clearSettingsCache();
    expect((await a.get('/api/admin/settings')).body.settings.session.heartbeatTimeoutSeconds).toBe(600);
    expect((await admin.get('/api/admin/settings')).body.settings.session.heartbeatTimeoutSeconds).not.toBe(600);

    // Audit entries belong to their cluster.
    const srmActions = (await a.get('/api/admin/audit-logs')).body.items.map((e: { action: string }) => e.action);
    expect(srmActions).toEqual(expect.arrayContaining(['CLUSTER_CREATED', 'DOMAIN_CREATED', 'SETTINGS_UPDATED']));
    expect((await admin.get('/api/admin/audit-logs')).body.items.map((e: { action: string }) => e.action)).not.toContain('DOMAIN_CREATED');
  });

  it('copying a cluster brings its domains, questions, papers and settings — never students — as an independent copy', async () => {
    await seedQuestions('ai-ml', { A: { mcq: 3 }, E: { coding: 1 } });
    await createPaper('ai-ml', { A: 2, E: 1 }, { name: 'AI/ML Round 1' });
    await registerIn('default');
    const copy = await createCluster(admin, 'VIT Chennai', 'default');
    expect(copy.copied).toEqual({ domains: 4, questions: 4, papers: 1 });
    const v = inCluster(admin, 'vit-chennai');
    expect((await v.get('/api/admin/questions')).body.total).toBe(4);
    const [paper] = (await v.get('/api/admin/papers')).body.items;
    expect(paper).toMatchObject({ name: 'AI/ML Round 1', isActive: true, ready: true, domain: { slug: 'ai-ml' } });
    expect((await v.get('/api/admin/students')).body.total).toBe(0);

    // Options are copied with the correct answer.
    const vitId = await clusterId('vit-chennai');
    const copiedMcq = await prisma.question.findFirstOrThrow({ where: { type: 'MCQ', domain: { clusterId: vitId } }, include: { options: true } });
    expect(copiedMcq.options).toHaveLength(4);
    expect(copiedMcq.options.filter((o) => o.isCorrect)).toHaveLength(1);

    // Deleting every question in the copy leaves the source untouched.
    const del = await v.post('/api/admin/questions/bulk-delete', { scope: 'all', mode: 'delete', confirm: 'DELETE' });
    expect(del.status).toBe(200);
    expect((await v.get('/api/admin/questions')).body.total).toBe(0);
    expect((await admin.get('/api/admin/questions')).body.total).toBe(4);

    // A question already in another cluster is not a duplicate here; inside the same cluster it is.
    await createCluster(admin, 'Anna University', 'default');
    const anna = inCluster(admin, 'anna-university');
    const csv = 'domain,section,type,question,option_a,option_b,answer\nAI/ML,A,MCQ,What is 2+2?,3,4,B\n';
    expect((await post(admin, '/api/admin/questions/import/commit', { format: 'csv', content: csv })).status).toBe(201);
    const elsewhere = await anna.post('/api/admin/questions/import/preview', { format: 'csv', content: csv });
    const same = await post(admin, '/api/admin/questions/import/preview', { format: 'csv', content: csv });
    expect(elsewhere.body.summary).toMatchObject({ valid: 1, duplicate: 0 });
    expect(same.body.summary).toMatchObject({ valid: 0, duplicate: 1 });
  });

  it('a student takes the assessment of their own cluster, signs in only through its link, and the header cannot move them', async () => {
    await createCluster(admin, 'SRM Ramapuram');
    const srmId = await clusterId('srm-ramapuram');
    const a = inCluster(admin, 'srm-ramapuram');
    await a.post('/api/admin/domains', { name: 'AI/ML' });
    await seedQuestions('ai-ml', { A: { mcq: 3 } }, { clusterId: srmId });
    await createPaper('ai-ml', { A: 2 }, { clusterId: srmId, name: 'SRM paper' });
    // Default cluster's ai-ml has no questions: a mix-up would make the start fail.
    const { agent, studentId } = await registerIn('srm-ramapuram', { registrationNumber: 'SRM00001', mobileNumber: '9111111111' });
    await completeDeviceCheck(agent);
    const start = await agent.post('/api/assessment/start').set(CSRF_HEADER, '1').set(CLUSTER_HEADER, 'default');
    expect(start.status).toBe(201);
    const session = await prisma.assessmentSession.findUniqueOrThrow({ where: { id: start.body.sessionId }, include: { paper: true } });
    expect(session.paper.name).toBe('SRM paper');
    expect(session.studentId).toBe(studentId);
    expect((await a.get('/api/admin/assessments')).body.total).toBe(1);
    expect((await admin.get('/api/admin/assessments')).body.total).toBe(0);
    expect((await a.get('/api/admin/reports')).body.total).toBe(1);
    expect((await admin.get('/api/admin/reports')).body.total).toBe(0);

    // Sign-in looks only inside the link's cluster.
    const creds = { registrationNumber: 'SRM00001', mobileNumber: '9111111111' };
    expect((await newAgent().post('/api/students/sign-in').set(CSRF_HEADER, '1').set(CLUSTER_HEADER, 'default').send(creds)).status).toBe(401);
    expect((await newAgent().post('/api/students/sign-in').set(CSRF_HEADER, '1').set(CLUSTER_HEADER, 'srm-ramapuram').send(creds)).body.error.code).toBe('ASSESSMENT_ALREADY_STARTED');

    // Each cluster is swept with its own heartbeat timeout.
    const s = (await a.get('/api/admin/settings')).body.settings;
    s.session.heartbeatTimeoutSeconds = 1800;
    await a.put('/api/admin/settings', s);
    clearSettingsCache();
    await prisma.assessmentSession.update({ where: { id: session.id }, data: { lastHeartbeatAt: new Date(Date.now() - 10 * 60_000) } });
    await sweepSessions();
    expect((await prisma.assessmentSession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe('IN_PROGRESS'); // 10 min < 30 min
  });

  it('unknown cluster links are rejected', async () => {
    const res = await newAgent().get('/api/students/domains').set(CLUSTER_HEADER, 'no-such-college');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('CLUSTER_NOT_FOUND');
    expect((await admin.get('/api/admin/domains').set(CLUSTER_HEADER, 'no-such-college')).status).toBe(404);
    // A browser that still remembers a deleted cluster can load the list and fall back to another one.
    const list = await admin.get('/api/admin/clusters').set(CLUSTER_HEADER, 'no-such-college').query({ cluster: 'no-such-college' });
    expect(list.status).toBe(200);
    expect(list.body.items.some((c: { isDefault: boolean }) => c.isDefault)).toBe(true);
    expect((await newAgent().get('/api/admin/clusters').set(CLUSTER_HEADER, 'no-such-college')).status).toBe(401);
  });

  it('"Delete all" in one cluster never touches another', async () => {
    await createCluster(admin, 'SRM Ramapuram', 'default');
    const a = inCluster(admin, 'srm-ramapuram');
    const keep = await registerIn('default');
    await registerIn('srm-ramapuram');
    await registerIn('srm-ramapuram');
    expect((await a.get('/api/admin/students/delete-all/preview')).body.total).toBe(2);
    expect((await a.post('/api/admin/students/delete-all', { confirm: 'DELETE' })).body).toEqual({ deleted: 2, archived: 0, purged: 0 });
    expect((await a.get('/api/admin/reports/delete-all/preview')).body.students).toBe(0);
    expect((await a.post('/api/admin/reports/delete-all', { confirm: 'DELETE' })).status).toBe(200);
    expect(await prisma.student.count({ where: { id: keep.studentId } })).toBe(1);
    expect((await admin.get('/api/admin/students')).body.total).toBe(1);
  });

  it('renames, refuses duplicates, deletes a cluster with everything in it, and never deletes the default cluster', async () => {
    await seedQuestions('ai-ml', { A: { mcq: 2 } });
    await createPaper('ai-ml', { A: 1 });
    await createCluster(admin, 'SRM Ramapuram', 'default');
    expect((await post(admin, '/api/admin/clusters', { name: 'srm ramapuram' })).status).toBe(409);
    expect((await admin.patch('/api/admin/clusters/srm-ramapuram').set(CSRF_HEADER, '1').send({ name: 'SRM Ramapuram Campus' })).body).toEqual({
      slug: 'srm-ramapuram',
      name: 'SRM Ramapuram Campus',
    });
    await registerIn('srm-ramapuram');
    const srmId = await clusterId('srm-ramapuram');

    expect((await admin.get('/api/admin/clusters/srm-ramapuram/delete-preview')).body).toMatchObject({ students: 1, domains: 4, questions: 2, papers: 1, runningAssessments: [] });
    expect((await admin.delete('/api/admin/clusters/srm-ramapuram').set(CSRF_HEADER, '1').send({})).status).toBe(400);
    const res = await admin.delete('/api/admin/clusters/srm-ramapuram').set(CSRF_HEADER, '1').send({ confirm: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.body.deleted).toMatchObject({ students: 1, domains: 4, questions: 2, papers: 1 });
    expect(await prisma.cluster.count({ where: { id: srmId } })).toBe(0);
    expect(await prisma.domain.count({ where: { clusterId: srmId } })).toBe(0);
    expect(await prisma.student.count({ where: { clusterId: srmId } })).toBe(0);
    expect(await prisma.systemSetting.count({ where: { key: `cluster:${srmId}` } })).toBe(0);
    // The default cluster still has everything.
    expect((await admin.get('/api/admin/questions')).body.total).toBe(2);
    expect(await prisma.domain.count({ where: domainKey('ai-ml').clusterId_slug })).toBe(1);

    const refuse = await admin.delete('/api/admin/clusters/default').set(CSRF_HEADER, '1').send({ confirm: 'DELETE' });
    expect(refuse.status).toBe(400);
    expect(refuse.body.error.code).toBe('CLUSTER_DEFAULT');
  });

  it('reviewers can switch clusters but not create, rename or delete them', async () => {
    const reviewer = await adminAgent('REVIEWER');
    expect((await reviewer.get('/api/admin/clusters')).status).toBe(200);
    expect((await post(reviewer, '/api/admin/clusters', { name: 'X College' })).status).toBe(403);
    expect((await reviewer.patch('/api/admin/clusters/default').set(CSRF_HEADER, '1').send({ name: 'Y' })).status).toBe(403);
    expect((await reviewer.delete('/api/admin/clusters/default').set(CSRF_HEADER, '1').send({ confirm: 'DELETE' })).status).toBe(403);
  });
});
