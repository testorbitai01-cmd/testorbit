import { CLUSTER_HEADER, CSRF_HEADER } from '@test-orbit/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { adminAgent, del, newAgent, post, registerStudent, registrationPayload, resetDb, type Agent } from './helpers.js';

beforeEach(resetDb);

const BOM = '﻿';
const HEADER = 'Name,Email,Phone number,College name,Department';
const lines = (text: string) => text.replace(BOM, '').trimEnd().split('\r\n');

describe('downloading student details from the Students page', () => {
  let admin: Agent;
  beforeEach(async () => {
    admin = await adminAgent();
  });

  it('downloads name, email, phone number, college and department of every student shown (all pages), as a CSV for Excel', async () => {
    await registerStudent(newAgent(), { fullName: 'Asha Kumar', collegeEmail: 'asha@college.edu', mobileNumber: '9876500001', collegeName: 'SRM Institute, Chennai', department: 'Computer Science' });
    await registerStudent(newAgent(), { fullName: 'Ravi', collegeEmail: 'ravi@college.edu', mobileNumber: '9876500002', collegeName: 'PSG College of Technology', department: 'ECE' });
    const gone = await registerStudent(newAgent(), { fullName: 'Deleted Student', collegeName: 'PSG College of Technology' });
    await del(admin, `/api/admin/students/${gone.student.id}`);

    // Page and page size are ignored: the file holds every matching student, not just one page.
    const res = await admin.get('/api/admin/students/export.csv').query({ sortBy: 'fullName', sortDir: 'asc', page: 2, pageSize: 1 });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="students-default-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.text.startsWith(BOM)).toBe(true); // Excel then reads names in any script correctly
    expect(lines(res.text)).toEqual([
      HEADER,
      'Asha Kumar,asha@college.edu,9876500001,"SRM Institute, Chennai",Computer Science',
      'Ravi,ravi@college.edu,9876500002,PSG College of Technology,ECE',
    ]);

    // The same search and filters as the list.
    expect(lines((await admin.get('/api/admin/students/export.csv').query({ college: 'PSG College of Technology' })).text)).toEqual([HEADER, 'Ravi,ravi@college.edu,9876500002,PSG College of Technology,ECE']);
    expect(lines((await admin.get('/api/admin/students/export.csv').query({ search: 'asha' })).text)).toHaveLength(2);
    expect(lines((await admin.get('/api/admin/students/export.csv').query({ department: 'Mechanical' })).text)).toEqual([HEADER]);

    expect((await prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'STUDENTS_EXPORTED' } })).details).toMatchObject({ rows: 2 });
  });

  it('holds only the students of the selected cluster, and is ADMIN-only', async () => {
    expect((await post(admin, '/api/admin/clusters', { name: 'Chennai Drive', copyFrom: 'default' })).status).toBe(201);
    const other = await newAgent()
      .post('/api/students/register')
      .set(CSRF_HEADER, '1')
      .set(CLUSTER_HEADER, 'chennai-drive')
      .send(registrationPayload({ fullName: 'Chennai Student', collegeEmail: 'chennai@college.edu' }));
    expect(other.status).toBe(201);
    await registerStudent(newAgent(), { fullName: 'Default Student', collegeEmail: 'default@college.edu' });

    const inDefault = lines((await admin.get('/api/admin/students/export.csv')).text);
    expect(inDefault).toHaveLength(2);
    expect(inDefault[1]).toMatch(/^Default Student,default@college\.edu,/);

    const res = await admin.get('/api/admin/students/export.csv').set(CLUSTER_HEADER, 'chennai-drive');
    expect(res.headers['content-disposition']).toMatch(/filename="students-chennai-drive-/);
    const inChennai = lines(res.text);
    expect(inChennai).toHaveLength(2);
    expect(inChennai[1]).toMatch(/^Chennai Student,chennai@college\.edu,/);

    const reviewer = await adminAgent('REVIEWER');
    expect((await reviewer.get('/api/admin/students/export.csv')).status).toBe(403);
    expect((await newAgent().get('/api/admin/students/export.csv')).status).toBe(401);
  });
});
