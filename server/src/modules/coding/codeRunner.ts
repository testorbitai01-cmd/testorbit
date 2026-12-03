/**
 * Runs code against test cases on Judge0 and judges the output (shared/src/coding.ts decides how
 * outputs are compared). Used by the student's "Run", the admin's "Try a solution" and marking.
 */
import { outputMatches, roundMarks, type OutputMatchMode, type RunVerdict, type RunnableLanguage } from '@test-orbit/shared';
import { runOnJudge0, type Judge0Result, type PollOptions } from '../../lib/judge0.js';

export interface RunConfig {
  language: RunnableLanguage;
  sourceCode: string;
  sqlSetup?: string | null;
  timeLimitSeconds: number;
  memoryLimitMb: number;
  outputMatch: OutputMatchMode;
}

export interface TestToRun {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  weight: number;
}

export interface TestOutcome {
  index: number;
  isSample: boolean;
  weight: number;
  verdict: RunVerdict;
  statusText: string;
  input: string;
  expectedOutput: string | null;
  stdout: string;
  stderr: string;
  compileOutput: string;
  timeMs: number | null;
  memoryKb: number | null;
}

const MAX_SHOWN = 8_000;
/** Long outputs are cut (an infinite print loop must not flood the page or the database). */
export const clip = (s: string, max = MAX_SHOWN) => (s.length > max ? `${s.slice(0, max)}\n… (output cut at ${max} characters)` : s);

/**
 * What Judge0 runs for one test. SQL has no standard input: the question's setup script and the
 * test's input (extra SQL, e.g. different data) run before the student's query.
 */
export function programFor(cfg: RunConfig, input: string): { sourceCode: string; stdin: string } {
  if (cfg.language === 'sql') return { sourceCode: [cfg.sqlSetup ?? '', input, cfg.sourceCode].filter((p) => p.trim() !== '').join('\n'), stdin: '' };
  return { sourceCode: cfg.sourceCode, stdin: input };
}

export function verdictOf(r: Judge0Result, expected: string | null, mode: OutputMatchMode): RunVerdict {
  if (r.statusId === 3) return expected === null ? 'RAN' : outputMatches(r.stdout, expected, mode) ? 'PASSED' : 'WRONG_ANSWER';
  if (r.statusId === 4) return 'WRONG_ANSWER';
  if (r.statusId === 5) return 'TIME_LIMIT';
  if (r.statusId === 6) return 'COMPILE_ERROR';
  if (r.statusId >= 7 && r.statusId <= 12) return 'RUNTIME_ERROR';
  return 'RUNNER_ERROR';
}

function outcome(index: number, test: { input: string; expectedOutput: string | null; isSample: boolean; weight: number }, r: Judge0Result, mode: OutputMatchMode): TestOutcome {
  return {
    index,
    isSample: test.isSample,
    weight: test.weight,
    verdict: verdictOf(r, test.expectedOutput, mode),
    statusText: r.statusText,
    input: clip(test.input, 2_000),
    expectedOutput: test.expectedOutput === null ? null : clip(test.expectedOutput, 2_000),
    stdout: clip(r.stdout),
    stderr: clip(r.stderr || r.message),
    compileOutput: clip(r.compileOutput),
    timeMs: r.timeMs,
    memoryKb: r.memoryKb,
  };
}

/** Run the code once per test case. */
export async function runTests(cfg: RunConfig, tests: TestToRun[], poll?: PollOptions): Promise<TestOutcome[]> {
  const results = await runOnJudge0(
    tests.map((t) => ({ language: cfg.language, ...programFor(cfg, t.input), cpuTimeLimitSeconds: cfg.timeLimitSeconds, memoryLimitMb: cfg.memoryLimitMb })),
    poll,
  );
  return results.map((r, i) => outcome(i, tests[i]!, r, cfg.outputMatch));
}

/** Run the code once with the student's own input (no expected output). */
export async function runCustom(cfg: RunConfig, input: string, poll?: PollOptions): Promise<TestOutcome> {
  const [r] = await runOnJudge0([{ language: cfg.language, ...programFor(cfg, input), cpuTimeLimitSeconds: cfg.timeLimitSeconds, memoryLimitMb: cfg.memoryLimitMb }], poll);
  return outcome(0, { input, expectedOutput: null, isSample: false, weight: 0 }, r!, cfg.outputMatch);
}

/** Marks for a set of test outcomes: the question's marks split by test weight. */
export function gradeOutcomes(outcomes: TestOutcome[], marks: number) {
  const totalWeight = outcomes.reduce((n, o) => n + o.weight, 0);
  const passed = outcomes.filter((o) => o.verdict === 'PASSED');
  const passedWeight = passed.reduce((n, o) => n + o.weight, 0);
  return {
    passed: passed.length,
    total: outcomes.length,
    passedWeight,
    totalWeight,
    marksAwarded: totalWeight > 0 ? roundMarks((marks * passedWeight) / totalWeight) : 0,
  };
}
