import { Router } from 'express';
import { clusterFromHeader } from './lib/cluster.js';
import { requireAdmin, requireRole } from './middleware/auth.js';
import { adminAssessmentsRouter } from './modules/admin/assessments.routes.js';
import { auditRouter } from './modules/admin/audit.routes.js';
import { clustersRouter, listClusters } from './modules/admin/clusters.routes.js';
import { dashboardRouter } from './modules/admin/dashboard.routes.js';
import { domainsRouter } from './modules/admin/domains.routes.js';
import { papersRouter } from './modules/admin/papers.routes.js';
import { questionsRouter } from './modules/admin/questions.routes.js';
import { reentryRouter } from './modules/admin/reentry.routes.js';
import { reportsRouter } from './modules/admin/reports.routes.js';
import { settingsRouter } from './modules/admin/settings.routes.js';
import { adminStudentsRouter } from './modules/admin/students.routes.js';
import { assessmentRouter } from './modules/assessment/assessment.routes.js';
import { adminAuthRouter } from './modules/auth/adminAuth.routes.js';
import { previewRouter } from './modules/coding/preview.routes.js';
import { deviceCheckRouter } from './modules/deviceCheck/deviceCheck.routes.js';
import { studentRouter } from './modules/students/student.routes.js';

export const apiRouter = Router();

// Public + student. Public routes run in the cluster of the student's link; once signed in,
// requireStudent switches to the student's own cluster (lib/cluster.ts).
apiRouter.use('/auth/admin', adminAuthRouter);
apiRouter.use('/students', clusterFromHeader, studentRouter);
apiRouter.use('/', deviceCheckRouter);
apiRouter.use('/assessment', clusterFromHeader, assessmentRouter);
// HTML answers: sandboxed live preview (students while answering, admins while reviewing).
apiRouter.use('/code-preview', previewRouter);

// Admin — every route below requires an authenticated admin session (server-side check).
const admin = Router();
admin.use(requireAdmin());
// The cluster list needs no cluster: it must load even when the browser remembers a deleted one.
admin.get('/clusters', listClusters);
// Every admin page works inside the cluster selected in the admin UI.
admin.use(clusterFromHeader);
admin.use('/clusters', clustersRouter);
admin.use('/dashboard', dashboardRouter);
admin.use('/domains', domainsRouter);
admin.use('/students', adminStudentsRouter);
admin.use('/assessments', adminAssessmentsRouter);
admin.use('/reports', reportsRouter);
// Answer keys, papers, re-entry decisions, audit logs and settings: ADMIN role only.
admin.use('/questions', requireRole('ADMIN'), questionsRouter);
admin.use('/papers', requireRole('ADMIN'), papersRouter);
admin.use('/reentry', requireRole('ADMIN'), reentryRouter);
admin.use('/audit-logs', requireRole('ADMIN'), auditRouter);
admin.use('/settings', requireRole('ADMIN'), settingsRouter);
apiRouter.use('/admin', admin);
