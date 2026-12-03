/**
 * Which coding answers are marked automatically (see grading.ts). Kept apart from grading.ts so the
 * session lifecycle can queue answers without importing the grading job.
 */
import { allowedLanguages, isRunnableLanguage, type CodeLanguage } from '@test-orbit/shared';
import { judge0Config } from '../../lib/judge0.js';

export const AUTO_EVAL_PENDING = 'PENDING';
export const AUTO_EVAL_DONE = 'DONE';
export const AUTO_EVAL_FAILED = 'FAILED';

/** Can an answer in `language` to this question be marked automatically right now? */
export function canAutoEvaluate(q: { type: string; codeLanguages: string[]; testCaseCount: number }, language: string | null | undefined): boolean {
  return (
    q.type === 'CODING' &&
    q.testCaseCount > 0 &&
    isRunnableLanguage(language) &&
    allowedLanguages(q.codeLanguages).includes(language as CodeLanguage) &&
    judge0Config() !== null
  );
}
