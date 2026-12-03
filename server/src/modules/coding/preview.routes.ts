/**
 * HTML answers are previewed, not run on Judge0. The page's own security policy blocks inline
 * scripts, so the preview is served as a separate document that the assessment / review page posts
 * (a plain form) into a sandboxed <iframe>:
 *  • `sandbox allow-scripts` without `allow-same-origin` — the preview gets an opaque origin: it cannot
 *    read Test Orbit's cookies, storage or pages, even if opened on its own;
 *  • `default-src 'none'` and `connect-src 'none'` — the student's HTML / CSS / JavaScript run, but
 *    cannot load or send anything over the network (images only as data: URLs);
 *  • only signed-in students and admins may use it (no anonymous content on this domain).
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { MAX_ANSWER_TEXT } from '@test-orbit/shared';
import { unauthorized } from '../../lib/errors.js';
import { resolveAdminSession, resolveStudentSession } from '../../lib/sessions.js';

export const previewRouter = Router();

export const PREVIEW_CSP = [
  'sandbox allow-scripts allow-modals',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

previewRouter.post('/', express.urlencoded({ extended: false, limit: '256kb' }), async (req, res) => {
  if (!(await resolveStudentSession(req)) && !(await resolveAdminSession(req))) throw unauthorized('Sign in to preview code');
  const { html } = z.object({ html: z.string().max(MAX_ANSWER_TEXT) }).parse(req.body ?? {});
  res.setHeader('Content-Security-Policy', PREVIEW_CSP);
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(html);
});
