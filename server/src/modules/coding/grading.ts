/**
 * Automatic marking of coding answers against the question's test cases.
 *
 * When an assessment ends, every answered coding question that can be marked automatically (it has
 * test cases, the answer is in an allowed runnable language and the code runner is set up) is queued
 * (autoEvalStatus = PENDING). A background job runs ALL test cases (hidden ones included) on Judge0
 * and awards the question's marks split by test weight. Everything else stays with a reviewer, as
 * before. A reviewer's marks are never overwritten by the job; an admin can re-run the tests on demand.
 */
import type { OutputMatchMode, RunnableLanguage } from '@test-orbit/shared';
import { RunnerError, judge0Config, type PollOptions } from '../../lib/judge0.js';
import { Prisma, num0, prisma, type Tx } from '../../lib/prisma.js';
import { lockSession, recomputeTotals } from '../assessment/lifecycle.js';
import { AUTO_EVAL_DONE, AUTO_EVAL_FAILED, AUTO_EVAL_PENDING, canAutoEvaluate } from './autoEvalPolicy.js';
import { clip, gradeOutcomes, runTests, type TestOutcome } from './codeRunner.js';

/** Attempts before a busy / unreachable runner gives up and leaves the answer to a reviewer. */
const MAX_ATTEMPTS = 6;

export interface AutoEvalResult {
  language: string;
  passed: number;
  total: number;
  passedWeight: number;
  totalWeight: number;
  marksAwarded: number;
  evaluatedAt: string;
  tests: TestOutcome[];
}

type Evaluation = { ok: true; result: AutoEvalResult } | { ok: false; reason: string };

/** Run every test case of the question against the student's saved answer. */
export async function evaluateCodingAnswer(sessionQuestionId: string, poll?: PollOptions): Promise<Evaluation> {
  const sq = await prisma.sessionQuestion.findUnique({
    where: { id: sessionQuestionId },
    include: { answer: { select: { answerText: true, language: true } }, question: { include: { testCases: { orderBy: { position: 'asc' } } } } },
  });
  if (!sq) return { ok: false, reason: 'Answer not found' };
  const q = sq.question;
  if (!q) return { ok: false, reason: 'The question was deleted from the question bank, so its test cases are gone' };
  const code = sq.answer?.answerText ?? '';
  const language = sq.answer?.language ?? null;
  if (!code.trim()) return { ok: false, reason: 'No code submitted' };
  if (!canAutoEvaluate({ type: q.type, codeLanguages: q.codeLanguages, testCaseCount: q.testCases.length }, language)) {
    return { ok: false, reason: judge0Config() ? 'This answer cannot be run against the test cases (language or test cases missing)' : 'The code runner is not set up' };
  }
  const outcomes = await runTests(
    {
      language: language as RunnableLanguage,
      sourceCode: code,
      sqlSetup: q.sqlSetup,
      timeLimitSeconds: q.timeLimitSeconds,
      memoryLimitMb: q.memoryLimitMb,
      outputMatch: q.outputMatch as OutputMatchMode,
    },
    q.testCases.map((t) => ({ input: t.input, expectedOutput: t.expectedOutput, isSample: t.isSample, weight: t.weight })),
    poll,
  );
  const grade = gradeOutcomes(outcomes, num0(sq.marks));
  return {
    ok: true,
    result: {
      language: language!,
      ...grade,
      evaluatedAt: new Date().toISOString(),
      // Stored per answer: keep outputs short.
      tests: outcomes.map((o) => ({ ...o, stdout: clip(o.stdout, 2_000), stderr: clip(o.stderr, 2_000), compileOutput: clip(o.compileOutput, 2_000) })),
    },
  };
}

const autoComment = (r: AutoEvalResult) => `Auto-evaluated: ${r.passed}/${r.total} test case(s) passed`;

/**
 * Store an evaluation. `override` (an admin re-running the tests) replaces the marks; otherwise
 * marks are set only if no reviewer has marked the answer yet.
 */
export async function applyAutoEvaluation(tx: Tx, sessionQuestionId: string, result: AutoEvalResult, opts: { override?: boolean; adminId?: string | null } = {}) {
  const sq = await tx.sessionQuestion.findUniqueOrThrow({ where: { id: sessionQuestionId } });
  await lockSession(tx, sq.sessionId);
  const current = await tx.sessionQuestion.findUniqueOrThrow({ where: { id: sessionQuestionId } });
  const setMarks = opts.override || current.marksAwarded === null;
  await tx.sessionQuestion.update({
    where: { id: sessionQuestionId },
    data: {
      autoEvalStatus: AUTO_EVAL_DONE,
      autoEvalResult: result as unknown as Prisma.InputJsonValue,
      autoEvalNextAt: null,
      ...(setMarks
        ? { marksAwarded: new Prisma.Decimal(result.marksAwarded), evaluatedAt: new Date(), evaluatedById: opts.adminId ?? null, evaluatorComment: autoComment(result) }
        : {}),
    },
  });
  if (setMarks) await recomputeTotals(tx, sq.sessionId);
  return { previous: current.marksAwarded === null ? null : Number(current.marksAwarded), marksSet: setMarks };
}

/** Background job: mark queued coding answers. Returns how many were marked. */
export async function gradePendingCode(now = new Date(), limit = 5): Promise<number> {
  const due = await prisma.sessionQuestion.findMany({
    where: { autoEvalStatus: AUTO_EVAL_PENDING, OR: [{ autoEvalNextAt: null }, { autoEvalNextAt: { lte: now } }] },
    select: { id: true, autoEvalAttempts: true },
    orderBy: { autoEvalNextAt: 'asc' },
    take: limit,
  });
  let graded = 0;
  for (const item of due) {
    try {
      const evaluation = await evaluateCodingAnswer(item.id);
      if (!evaluation.ok) {
        await prisma.sessionQuestion.update({
          where: { id: item.id },
          data: { autoEvalStatus: AUTO_EVAL_FAILED, autoEvalNextAt: null, autoEvalResult: { error: evaluation.reason } },
        });
        continue;
      }
      await prisma.$transaction((tx) => applyAutoEvaluation(tx, item.id, evaluation.result));
      graded += 1;
    } catch (e) {
      if (!(e instanceof RunnerError)) throw e;
      const attempts = item.autoEvalAttempts + 1;
      const giveUp = e.kind === 'NOT_CONFIGURED' || attempts >= MAX_ATTEMPTS;
      await prisma.sessionQuestion.update({
        where: { id: item.id },
        data: giveUp
          ? { autoEvalStatus: AUTO_EVAL_FAILED, autoEvalAttempts: attempts, autoEvalNextAt: null, autoEvalResult: { error: `${e.message} A reviewer needs to mark this answer.` } }
          : // Back off: 30 s, 1 min, 2 min, 4 min, 8 min.
            { autoEvalAttempts: attempts, autoEvalNextAt: new Date(now.getTime() + 30_000 * 2 ** (attempts - 1)), autoEvalResult: { error: e.message } },
      });
      // A busy / unreachable runner will fail the rest of this round too.
      if (e.kind !== 'NOT_CONFIGURED') break;
    }
  }
  return graded;
}
