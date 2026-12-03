import { CLUSTER_HEADER, CSRF_HEADER } from '@test-orbit/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { adminAgent, createPaper, del, newAgent, post, registerStudent, registrationPayload, resetDb, seedQuestions, startedStudent, type Agent } from './helpers.js';

beforeEach(resetDb);

const register = (collegeName: string) => registerStudent(newAgent(), { collegeName });

describe('college names typed in different ways', () => {
  let admin: Agent;
  beforeEach(async () => {
    admin = await adminAgent();
  });

  it('filters list one entry per college whatever the capitals, spacing or punctuation, and match every spelling', async () => {
    await register('SATHYABAMA COLLEGE OF ENGINEERING AND TECHNOLOGY');
    await register('Sathyabama College of engineering and technology');
    await register('Sathyabama College of Engineering & Technology.');
    await register('SATHYABAMA COLLEGE');
    await register('SRM Institute of Science and Technology');

    const { colleges } = (await admin.get('/api/admin/students/filters')).body;
    expect(colleges).toHaveLength(3);
    expect(colleges).toContain('SATHYABAMA COLLEGE');
    expect(colleges.filter((c: string) => /engineering/i.test(c))).toHaveLength(1);

    // Picking the college in the filter finds all three spellings.
    const pick = colleges.find((c: string) => /engineering/i.test(c));
    expect((await admin.get('/api/admin/students').query({ college: pick })).body.total).toBe(3);
    expect((await admin.get('/api/admin/students').query({ college: 'SATHYABAMA COLLEGE' })).body.total).toBe(1);
  });

  it('registration tidies extra spaces and suggests existing college names of the link’s cluster', async () => {
    const { student } = await register('  SRM   Institute  of Science and Technology ');
    expect((await prisma.student.findUniqueOrThrow({ where: { id: student.id } })).collegeName).toBe('SRM Institute of Science and Technology');
    await register('srm institute of science and technology');
    expect((await newAgent().get('/api/students/colleges')).body.colleges).toEqual(['SRM Institute of Science and Technology']);
  });

  it('merges spellings into one name for every student of the cluster (archived and in reports too), audit-logged', async () => {
    await seedQuestions('ai-ml', { A: { mcq: 2 } });
    await createPaper('ai-ml', { A: 1 });
    await register('SATHYABAMA COLLEGE');
    await register('Sathyabama Univ');
    const archived = await startedStudent({ collegeName: 'sathyabama college of engg' });
    expect((await post(archived.agent, `/api/assessment/${archived.sessionId}/submit`)).status).toBe(200);
    await del(admin, `/api/admin/students/${archived.studentId}`); // archived: still in reports
    const other = await register('SRM Institute of Science and Technology');

    const groups = (await admin.get('/api/admin/students/colleges')).body.items;
    expect(groups.map((g: { name: string }) => g.name)).toEqual(['SATHYABAMA COLLEGE', 'sathyabama college of engg', 'Sathyabama Univ', 'SRM Institute of Science and Technology']);

    const from = ['SATHYABAMA COLLEGE', 'Sathyabama Univ', 'sathyabama college of engg'];
    const into = ' Sathyabama Institute of Science and Technology ';
    expect((await post(admin, '/api/admin/students/colleges/merge', { from, into: 'x' })).status).toBe(400);
    const res = await post(admin, '/api/admin/students/colleges/merge', { from, into });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ into: 'Sathyabama Institute of Science and Technology', students: 3 });
    expect(await prisma.student.count({ where: { collegeName: 'Sathyabama Institute of Science and Technology' } })).toBe(3);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: other.student.id } })).collegeName).toBe('SRM Institute of Science and Technology');
    const report = (await admin.get('/api/admin/reports').query({ college: 'Sathyabama Institute of Science and Technology' })).body;
    expect(report.total).toBe(1); // the archived student's result now carries the merged name
    expect((await prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'COLLEGE_NAMES_MERGED' } })).details).toMatchObject({ into: 'Sathyabama Institute of Science and Technology', students: 3 });
  });

  it('merging in one cluster never changes another cluster, and is ADMIN-only', async () => {
    await post(admin, '/api/admin/clusters', { name: 'Chennai Drive', copyFrom: 'default' });
    const other = await newAgent()
      .post('/api/students/register')
      .set(CSRF_HEADER, '1')
      .set(CLUSTER_HEADER, 'chennai-drive')
      .send(registrationPayload({ collegeName: 'SATHYABAMA COLLEGE' }));
    expect(other.status).toBe(201);
    await register('SATHYABAMA COLLEGE');
    await register('Sathyabama Univ');
    const res = await post(admin, '/api/admin/students/colleges/merge', { from: ['SATHYABAMA COLLEGE', 'Sathyabama Univ'], into: 'Sathyabama' });
    expect(res.body.students).toBe(2);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: other.body.student.id } })).collegeName).toBe('SATHYABAMA COLLEGE');

    const reviewer = await adminAgent('REVIEWER');
    expect((await reviewer.get('/api/admin/students/colleges')).status).toBe(403);
    expect((await post(reviewer, '/api/admin/students/colleges/merge', { from: ['Sathyabama'], into: 'X College' })).status).toBe(403);
  });
});
