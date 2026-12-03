import { z } from 'zod';
import { CODE_LANGUAGES, CODE_LIMITS, OUTPUT_MATCH_MODES, isRunnableLanguage } from '../coding.js';
import { DIFFICULTIES, QUESTION_TYPES, SECTION_KEY_PATTERN } from '../constants.js';
import { domainSlugSchema } from './domain.js';

/** Section identifier, normalised to upper case ("a" → "A"). */
export const sectionKeySchema = z
  .string({ error: 'Section is required' })
  .trim()
  .toUpperCase()
  .regex(SECTION_KEY_PATTERN, { error: 'Section must be 1–8 letters or digits (e.g. A, F, SQL1)' });

export const MAX_OPTIONS = 6;
export const MIN_OPTIONS = 2;

const marksSchema = z.coerce
  .number({ error: 'Marks must be a number' })
  .min(0, { error: 'Marks cannot be negative' })
  .max(100, { error: 'Marks must be at most 100' })
  .refine((v) => Number.isInteger(v * 100), { error: 'Use at most 2 decimal places' });

export const questionOptionInputSchema = z.object({
  /** Present when editing an existing option. */
  id: z.string().optional(),
  text: z.string().trim().min(1, { error: 'Option text is required' }).max(2000),
  isCorrect: z.boolean(),
});

/** One test case of a coding question. Sample cases are shown to students; the rest are hidden. */
export const testCaseInputSchema = z.object({
  input: z.string().max(CODE_LIMITS.maxTestText, { error: `Test input is limited to ${CODE_LIMITS.maxTestText} characters` }).default(''),
  expectedOutput: z.string().max(CODE_LIMITS.maxTestText, { error: `Expected output is limited to ${CODE_LIMITS.maxTestText} characters` }),
  isSample: z.boolean().default(false),
  /** Share of the question's marks (relative to the other test cases). */
  weight: z.coerce.number().int().min(1, { error: 'Weight must be at least 1' }).max(100, { error: 'Weight must be at most 100' }).default(1),
});
export type TestCaseInput = z.input<typeof testCaseInputSchema>;

/** Run limits and output matching of a coding question (also used to try a solution in the editor). */
export const codeLimitsSchema = z.object({
  timeLimitSeconds: z.coerce
    .number({ error: 'Time limit must be a number' })
    .min(CODE_LIMITS.timeLimitSeconds.min, { error: `Time limit must be at least ${CODE_LIMITS.timeLimitSeconds.min} s` })
    .max(CODE_LIMITS.timeLimitSeconds.max, { error: `Time limit must be at most ${CODE_LIMITS.timeLimitSeconds.max} s` })
    .default(CODE_LIMITS.timeLimitSeconds.default),
  memoryLimitMb: z.coerce
    .number({ error: 'Memory limit must be a number' })
    .int({ error: 'Memory limit must be a whole number' })
    .min(CODE_LIMITS.memoryLimitMb.min, { error: `Memory limit must be at least ${CODE_LIMITS.memoryLimitMb.min} MB` })
    .max(CODE_LIMITS.memoryLimitMb.max, { error: `Memory limit must be at most ${CODE_LIMITS.memoryLimitMb.max} MB` })
    .default(CODE_LIMITS.memoryLimitMb.default),
  outputMatch: z.enum(OUTPUT_MATCH_MODES).default('TRIM'),
  /** SQL questions: CREATE TABLE / INSERT statements run before every test (shown to students). */
  sqlSetup: z.string().max(CODE_LIMITS.maxTestText, { error: `The SQL setup is limited to ${CODE_LIMITS.maxTestText} characters` }).optional().nullable(),
});

export const questionInputSchema = z
  .object({
    domainSlug: domainSlugSchema,
    section: sectionKeySchema,
    type: z.enum(QUESTION_TYPES, { error: 'Type must be MCQ or CODING' }),
    text: z.string().trim().min(5, { error: 'Question text must be at least 5 characters' }).max(10000),
    options: z.array(questionOptionInputSchema).default([]),
    marks: marksSchema.refine((v) => v > 0, { error: 'Marks must be greater than 0' }),
    negativeMarks: marksSchema.default(0),
    difficulty: z.enum(DIFFICULTIES, { error: 'Difficulty must be EASY, MEDIUM or HARD' }).default('MEDIUM'),
    explanation: z.string().trim().max(5000).optional().nullable(),
    isActive: z.boolean().default(true),
    externalRef: z.string().trim().max(100).optional().nullable(),
    // ── Coding questions only (ignored for MCQs) ──
    /** Languages students may answer in; empty = every language. */
    codeLanguages: z.array(z.enum(CODE_LANGUAGES, { error: 'Unknown language' })).max(CODE_LANGUAGES.length).default([]),
    /** Starting code per language (missing languages use the built-in template). */
    starterCode: z.partialRecord(z.enum(CODE_LANGUAGES), z.string().max(CODE_LIMITS.maxStarterCode)).default({}),
    testCases: z.array(testCaseInputSchema).max(CODE_LIMITS.maxTestCases, { error: `At most ${CODE_LIMITS.maxTestCases} test cases` }).default([]),
    ...codeLimitsSchema.shape,
  })
  .superRefine((q, ctx) => {
    if (q.type === 'MCQ') {
      if (q.options.length < MIN_OPTIONS || q.options.length > MAX_OPTIONS) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: `MCQs need between ${MIN_OPTIONS} and ${MAX_OPTIONS} options` });
      }
      const correct = q.options.filter((o) => o.isCorrect).length;
      if (correct !== 1) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'MCQs need exactly one correct option' });
      }
      const texts = q.options.map((o) => o.text.trim().toLowerCase());
      if (new Set(texts).size !== texts.length) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Options must be unique' });
      }
      if (q.negativeMarks > q.marks) {
        ctx.addIssue({ code: 'custom', path: ['negativeMarks'], message: 'Negative marks cannot exceed marks' });
      }
    } else {
      if (q.options.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Coding questions must not have options' });
      }
      if (q.negativeMarks > 0) {
        ctx.addIssue({ code: 'custom', path: ['negativeMarks'], message: 'Coding questions do not support negative marks' });
      }
      if (new Set(q.codeLanguages).size !== q.codeLanguages.length) {
        ctx.addIssue({ code: 'custom', path: ['codeLanguages'], message: 'Each language can be listed once' });
      }
      // Test cases are only run for runnable languages (HTML / XML answers are marked by an admin).
      if (q.testCases.length > 0 && q.codeLanguages.length > 0 && !q.codeLanguages.some((l) => isRunnableLanguage(l))) {
        ctx.addIssue({ code: 'custom', path: ['testCases'], message: 'Test cases need at least one language that can be run (not only HTML / XML)' });
      }
    }
  });

export type QuestionInput = z.input<typeof questionInputSchema>;
export type QuestionData = z.output<typeof questionInputSchema>;

export const questionListQuerySchema = z.object({
  domain: domainSlugSchema.optional(),
  section: sectionKeySchema.optional(),
  type: z.enum(QUESTION_TYPES).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  active: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
