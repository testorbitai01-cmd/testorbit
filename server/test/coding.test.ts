import { CSRF_HEADER } from '@test-orbit/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { setJudge0ConfigForTests } from '../src/lib/judge0.js';
import { prisma } from '../src/lib/prisma.js';
import { gradePendingCode } from '../src/modules/coding/grading.js';
import { startFakeJudge0 } from './fakeJudge0.js';
import { adminAgent, createPaper, getView, newAgent, post, put, resetDb, seedQuestions, startedStudent, updateSettings, type Agent } from './helpers.js';

let judge0: Awaited<ReturnType<typeof startFakeJudge0>>;
const useFakeJudge0 = () =>
  setJudge0ConfigForTests(
    { url: judge0.url, headers: { 'X-RapidAPI-Key': 'test-rapidapi-key', 'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com' }, provider: 'rapidapi' },
    { firstPollMs: 5, pollEveryMs: 5 },
  );

beforeAll(async () => {
  judge0 = await startFakeJudge0();
});
afterAll(async () => {
  setJudge0ConfigForTests(undefined);
  await judge0.close();
});
beforeEach(async () => {
  await resetDb();
  judge0.reset();
  useFakeJudge0();
});
afterEach(() => setJudge0ConfigForTests(undefined));

const SUM_QUESTION = {
  domainSlug: 'ai-ml',
  section: 'E',
  type: 'CODING',
  text: 'Print the sum of the numbers on standard input.',
  marks: 10,
  codeLanguages: ['python3', 'java', 'sql', 'html'],
  starterCode: { python3: '# read the numbers and print their sum\n' },
  timeLimitSeconds: 2,
  memoryLimitMb: 128,
  outputMatch: 'TRIM',
  testCases: [
    { input: '1 2', expectedOutput: '3', isSample: true, weight: 1 },
    { input: '10 20 30', expectedOutput: 'HIDDEN-60', isSample: false, weight: 2 },
    { input: '5', expectedOutput: '5', isSample: false, weight: 1 },
  ],
};

/** A paper with one MCQ (section A) and the coding question (section E); a student who started it. */
async function setup(question: object = SUM_QUESTION) {
  const admin = await adminAgent();
  await seedQuestions('ai-ml', { A: { mcq: 1 } });
  const created = await post(admin, '/api/admin/questions', question);
  if (created.status !== 201) throw new Error(`create failed: ${created.status} ${JSON.stringify(created.body)}`);
  await createPaper('ai-ml', { A: 1, E: 1 });
  const s = await startedStudent();
  const view = await getView(s.agent, s.sessionId);
  const coding = view.questions.find((q) => q.type === 'CODING')!;
  return { admin, ...s, sqId: coding.id, questionId: created.body.id as string };
}

const run = (agent: Agent, sessionId: string, sqId: string, body: object) => post(agent, `/api/assessment/${sessionId}/questions/${sqId}/run`, body);
const answer = (agent: Agent, sessionId: string, sqId: string, code: string, language: string, clientSeq = 1) =>
  post(agent, `/api/assessment/${sessionId}/answers`, { sessionQuestionId: sqId, answerText: code, language, clientSeq });

describe('coding questions: question bank', () => {
  it('stores languages, starter code, limits and test cases; validates them', async () => {
    const admin = await adminAgent();
    const res = await post(admin, '/api/admin/questions', SUM_QUESTION);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      codeLanguages: ['python3', 'java', 'sql', 'html'],
      starterCode: { python3: '# read the numbers and print their sum\n' },
      timeLimitSeconds: 2,
      memoryLimitMb: 128,
      outputMatch: 'TRIM',
      testCases: SUM_QUESTION.testCases,
    });
    // Editing replaces the test cases.
    const edited = await put(admin, `/api/admin/questions/${res.body.id}`, { ...SUM_QUESTION, testCases: [{ input: '4 4', expectedOutput: '8', isSample: true }] });
    expect(edited.status).toBe(200);
    expect(edited.body.testCases).toEqual([{ input: '4 4', expectedOutput: '8', isSample: true, weight: 1 }]);
    expect(await prisma.questionTestCase.count()).toBe(1);

    const htmlOnly = await post(admin, '/api/admin/questions', { ...SUM_QUESTION, codeLanguages: ['html'] });
    expect(htmlOnly.status).toBe(400);
    expect(htmlOnly.body.error.details.fieldErrors.testCases).toMatch(/at least one language that can be run/);
    const tooSlow = await post(admin, '/api/admin/questions', { ...SUM_QUESTION, timeLimitSeconds: 60 });
    expect(tooSlow.body.error.details.fieldErrors.timeLimitSeconds).toMatch(/at most 15/);
  });

  it('imports coding questions with test cases from JSON', async () => {
    const admin = await adminAgent();
    const content = JSON.stringify([
      {
        domain: 'AI/ML',
        section: 'E',
        type: 'CODING',
        question: 'Reverse the input line.',
        marks: 5,
        languages: ['Python', 'C++', 'js'],
        test_cases: [
          { input: 'abc', output: 'cba', sample: true },
          { stdin: 'xy', expected_output: 'yx', weight: 3 },
        ],
      },
    ]);
    const res = await post(admin, '/api/admin/questions/import/commit', { format: 'json', content });
    expect(res.status).toBe(201);
    const q = await prisma.question.findFirstOrThrow({ where: { text: 'Reverse the input line.' }, include: { testCases: { orderBy: { position: 'asc' } } } });
    expect(q.codeLanguages).toEqual(['python3', 'cpp', 'javascript']);
    expect(q.testCases.map((t) => [t.input, t.expectedOutput, t.isSample, t.weight])).toEqual([
      ['abc', 'cba', true, 1],
      ['xy', 'yx', false, 3],
    ]);
  });
});

describe('coding questions: the student sees samples, never hidden tests', () => {
  it('sends allowed languages with starter code, sample tests and how many hidden tests exist', async () => {
    const { agent, sessionId } = await setup();
    const res = await agent.get(`/api/assessment/${sessionId}`);
    const coding = res.body.questions.find((q: { type: string }) => q.type === 'CODING');
    expect(coding.coding).toMatchObject({
      languages: ['python3', 'java', 'sql', 'html'],
      samples: [{ input: '1 2', expectedOutput: '3' }],
      hiddenTestCount: 2,
      timeLimitSeconds: 2,
      runsUsed: 0,
    });
    expect(coding.coding.starterCode.python3).toBe('# read the numbers and print their sum\n');
    expect(coding.coding.starterCode.java).toMatch(/public class Main/); // built-in template
    expect(res.body.codeRunner).toEqual({ enabled: true, maxRunsPerQuestion: 20 });
    expect(JSON.stringify(res.body)).not.toContain('HIDDEN-60');
    expect(JSON.stringify(res.body)).not.toContain('10 20 30');
  });
});

describe('coding questions: Run', () => {
  it('runs the sample tests on Judge0 and judges the output', async () => {
    const { agent, sessionId, sqId } = await setup();
    const res = await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'SUM' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: 'samples', runsUsed: 1, maxRuns: 20 });
    expect(res.body.results).toEqual([expect.objectContaining({ verdict: 'PASSED', input: '1 2', expectedOutput: '3', stdout: '3\n', timeMs: 12, memoryKb: 3200 })]);
    // Only the sample ran, with the newest Python, the question's limits and the API key.
    expect(judge0.received).toHaveLength(1);
    expect(judge0.received[0]).toMatchObject({ language_id: 92, stdin: '1 2', cpu_time_limit: 2, memory_limit: 128 * 1024 });
    expect(judge0.received[0]!.headers['x-rapidapi-key']).toBe('test-rapidapi-key');

    const wrong = await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'ECHO' });
    expect(wrong.body.results[0]).toMatchObject({ verdict: 'WRONG_ANSWER', stdout: '1 2' });
    const compile = await run(agent, sessionId, sqId, { language: 'java', sourceCode: 'SYNTAX' });
    expect(compile.body.results[0]).toMatchObject({ verdict: 'COMPILE_ERROR', compileOutput: expect.stringMatching(/expected ';'/) });
    expect(judge0.received.at(-1)!.language_id).toBe(91); // newest Java, never JavaFX
  });

  it('runs a custom input, refuses other languages / HTML, and counts runs up to the limit', async () => {
    await updateSettings((s) => {
      s.session.maxCodeRunsPerQuestion = 2;
    });
    const { agent, sessionId, sqId } = await setup();
    const custom = await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'UPPER', customInput: 'hello' });
    expect(custom.body).toMatchObject({ mode: 'custom', results: [{ verdict: 'RAN', stdout: 'HELLO', expectedOutput: null }], runsUsed: 1, maxRuns: 2 });
    expect((await run(agent, sessionId, sqId, { language: 'cpp', sourceCode: 'SUM' })).body.error.code).toBe('LANGUAGE_NOT_ALLOWED');
    expect((await run(agent, sessionId, sqId, { language: 'html', sourceCode: '<p>x</p>' })).body.error.code).toBe('NOT_RUNNABLE');
    expect((await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'SUM' })).body.runsUsed).toBe(2);
    const limit = await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'SUM' });
    expect(limit.status).toBe(409);
    expect(limit.body.error.code).toBe('RUN_LIMIT_REACHED');
  });

  it('a busy runner is reported and the run is not counted; without a runner Run is unavailable', async () => {
    const { agent, sessionId, sqId } = await setup();
    judge0.failWith(429);
    const busy = await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'SUM' });
    expect(busy.status).toBe(503);
    expect(busy.body.error.code).toBe('RUNNER_BUSY');
    expect((await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } })).runCount).toBe(0);
    judge0.failWith(null);

    setJudge0ConfigForTests(null);
    const off = await run(agent, sessionId, sqId, { language: 'python3', sourceCode: 'SUM' });
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('RUNNER_NOT_CONFIGURED');
    expect((await getView(agent, sessionId) as unknown as { codeRunner: { enabled: boolean } }).codeRunner.enabled).toBe(false);
  });

  it('SQL runs the setup script, the test input and then the student query', async () => {
    const { agent, sessionId, sqId } = await setup({
      ...SUM_QUESTION,
      sqlSetup: 'CREATE TABLE t(x INT); INSERT INTO t VALUES (1);',
      testCases: [{ input: 'INSERT INTO t VALUES (2);', expectedOutput: 'x', isSample: true }],
    });
    await run(agent, sessionId, sqId, { language: 'sql', sourceCode: 'SELECT * FROM t; -- SOURCE' });
    expect(judge0.received[0]).toMatchObject({ language_id: 82, stdin: '', source: 'CREATE TABLE t(x INT); INSERT INTO t VALUES (1);\nINSERT INTO t VALUES (2);\nSELECT * FROM t; -- SOURCE' });
  });

  it('saves the language with the code and refuses languages the question does not allow', async () => {
    const { agent, sessionId, sqId } = await setup();
    expect((await answer(agent, sessionId, sqId, 'SUM', 'python3')).status).toBe(200);
    expect((await getView(agent, sessionId)).answers[sqId]).toMatchObject({ answerText: 'SUM', language: 'python3' });
    expect((await answer(agent, sessionId, sqId, 'SUM', 'ruby', 2)).body.error.code).toBe('LANGUAGE_NOT_ALLOWED');
  });
});

describe('coding questions: automatic marking', () => {
  it('runs every test case (hidden too) after submission and awards marks by test weight', async () => {
    const { admin, agent, sessionId, sqId } = await setup({
      ...SUM_QUESTION,
      testCases: [
        { input: '1 2', expectedOutput: '3', isSample: true, weight: 1 },
        { input: '10 20 30', expectedOutput: '60', isSample: false, weight: 2 },
        { input: '5', expectedOutput: '6', isSample: false, weight: 1 }, // deliberately wrong expected output
      ],
    });
    await answer(agent, sessionId, sqId, 'SUM', 'python3');
    expect((await post(agent, `/api/assessment/${sessionId}/submit`)).status).toBe(200);
    expect(await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } })).toMatchObject({ autoEvalStatus: 'PENDING', marksAwarded: null });
    expect((await prisma.assessmentSession.findUniqueOrThrow({ where: { id: sessionId } })).evaluationStatus).toBe('PENDING_MANUAL_REVIEW');

    judge0.reset();
    expect(await gradePendingCode()).toBe(1);
    expect(judge0.received.map((r) => r.stdin)).toEqual(['1 2', '10 20 30', '5']);
    const sq = await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } });
    expect(sq.autoEvalStatus).toBe('DONE');
    expect(Number(sq.marksAwarded)).toBe(7.5); // 3 of 4 weight → 7.5 / 10
    expect(sq.evaluatorComment).toBe('Auto-evaluated: 2/3 test case(s) passed');
    const session = await prisma.assessmentSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(session.evaluationStatus).toBe('COMPLETE');
    expect(Number(session.codingScore)).toBe(7.5);

    // Admins see every test result; the existing audited correction still works.
    const detail = (await admin.get(`/api/admin/assessments/${sessionId}`)).body;
    const q = detail.questions.find((x: { id: string }) => x.id === sqId);
    expect(q).toMatchObject({ language: 'python3', autoEvaluation: { status: 'DONE', result: { passed: 2, total: 3, marksAwarded: 7.5 } } });
    expect(q.autoEvaluation.result.tests.map((t: { verdict: string }) => t.verdict)).toEqual(['PASSED', 'PASSED', 'WRONG_ANSWER']);
    const corrected = await post(admin, `/api/admin/assessments/${sessionId}/questions/${sqId}/correction`, { marksAwarded: 10, reason: 'Expected output of test 3 was wrong' });
    expect(corrected.status).toBe(200);
  });

  it('after fixing a test case an admin re-runs the tests; the new marks replace the old (audited)', async () => {
    const { admin, agent, sessionId, sqId, questionId } = await setup({ ...SUM_QUESTION, testCases: [{ input: '2 2', expectedOutput: '5', isSample: false }] });
    await answer(agent, sessionId, sqId, 'SUM', 'python3');
    await post(agent, `/api/assessment/${sessionId}/submit`);
    await gradePendingCode();
    expect(Number((await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } })).marksAwarded)).toBe(0);

    await put(admin, `/api/admin/questions/${questionId}`, { ...SUM_QUESTION, testCases: [{ input: '2 2', expectedOutput: '4', isSample: false }] });
    const res = await post(admin, `/api/admin/assessments/${sessionId}/questions/${sqId}/auto-evaluate`, {});
    expect(res.status).toBe(200);
    expect(res.body.questions.find((x: { id: string }) => x.id === sqId).marksAwarded).toBe(10);
    expect((await prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'CODING_AUTO_EVALUATED' } })).details).toMatchObject({ oldValue: 0, newValue: 10 });
  });

  it('a compilation error scores 0; a reviewer who marked first keeps their marks', async () => {
    const one = await setup();
    await answer(one.agent, one.sessionId, one.sqId, 'SYNTAX', 'java');
    await post(one.agent, `/api/assessment/${one.sessionId}/submit`);
    // The reviewer is faster than the background job.
    expect((await put(one.admin, `/api/admin/assessments/${one.sessionId}/questions/${one.sqId}/evaluation`, { marksAwarded: 4, comment: 'partial logic' })).status).toBe(200);
    await gradePendingCode();
    const sq = await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: one.sqId } });
    expect(sq.autoEvalStatus).toBe('DONE');
    expect(Number(sq.marksAwarded)).toBe(4);
    expect((sq.autoEvalResult as { marksAwarded: number; tests: { verdict: string }[] }).marksAwarded).toBe(0);
    expect((sq.autoEvalResult as { tests: { verdict: string }[] }).tests.every((t) => t.verdict === 'COMPILE_ERROR')).toBe(true);
  });

  it('HTML answers and questions without test cases stay with a reviewer', async () => {
    const { agent, sessionId, sqId } = await setup();
    await answer(agent, sessionId, sqId, '<h1>Hi</h1>', 'html');
    await post(agent, `/api/assessment/${sessionId}/submit`);
    expect(await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } })).toMatchObject({ autoEvalStatus: null, marksAwarded: null });
    expect(await gradePendingCode()).toBe(0);
  });

  it('retries while the runner is busy, then leaves the answer to a reviewer', async () => {
    const { agent, sessionId, sqId } = await setup();
    await answer(agent, sessionId, sqId, 'SUM', 'python3');
    await post(agent, `/api/assessment/${sessionId}/submit`);
    judge0.failWith(429);
    expect(await gradePendingCode()).toBe(0);
    let sq = await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } });
    expect(sq).toMatchObject({ autoEvalStatus: 'PENDING', autoEvalAttempts: 1, marksAwarded: null });
    expect(sq.autoEvalNextAt!.getTime()).toBeGreaterThan(Date.now());
    // Each retry waits longer (back-off); move the clock past it every time.
    for (let i = 1; i <= 6; i++) await gradePendingCode(new Date(Date.now() + i * 60 * 60_000));
    sq = await prisma.sessionQuestion.findUniqueOrThrow({ where: { id: sqId } });
    expect(sq.autoEvalStatus).toBe('FAILED');
    expect((sq.autoEvalResult as { error: string }).error).toMatch(/A reviewer needs to mark this answer/);
    expect(sq.marksAwarded).toBeNull(); // pending manual review, as before
  });
});

describe('coding questions: admin tools', () => {
  it('"Try a solution" runs all (unsaved) test cases; the runner status is reported', async () => {
    const admin = await adminAgent();
    expect((await admin.get('/api/admin/questions/code-runner')).body).toEqual({ enabled: true, provider: 'rapidapi' });
    const res = await post(admin, '/api/admin/questions/code-run', {
      language: 'python3',
      sourceCode: 'SUM',
      testCases: [
        { input: '1 1', expectedOutput: '2', isSample: true },
        { input: '2 2', expectedOutput: '5' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: 'tests', passed: 1, total: 2 });
    expect(res.body.results.map((r: { stdout: string }) => r.stdout)).toEqual(['2\n', '4\n']);
    setJudge0ConfigForTests(null);
    expect((await admin.get('/api/admin/questions/code-runner')).body).toEqual({ enabled: false, provider: null });
  });

  it('copying a cluster copies coding settings and test cases', async () => {
    const admin = await adminAgent();
    await post(admin, '/api/admin/questions', SUM_QUESTION);
    expect((await post(admin, '/api/admin/clusters', { name: 'VIT', copyFrom: 'default' })).status).toBe(201);
    const copies = await prisma.question.findMany({ where: { type: 'CODING' }, include: { testCases: true } });
    expect(copies).toHaveLength(2);
    expect(copies.map((q) => q.testCases.length)).toEqual([3, 3]);
    expect(copies.every((q) => q.codeLanguages.join() === 'python3,java,sql,html' && q.timeLimitSeconds === 2)).toBe(true);
  });
});

describe('HTML preview', () => {
  it('serves the HTML in a locked-down sandbox, only to signed-in users from this site', async () => {
    const { agent } = await setup();
    const html = '<h1 id="x">Hello</h1><script>document.getElementById("x").textContent = "JS ran"</script>';
    const ok = await agent.post('/api/code-preview').set('Origin', env.appOrigin).type('form').send({ html });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe(html);
    expect(ok.headers['content-type']).toMatch(/text\/html/);
    expect(ok.headers['content-security-policy']).toMatch(/^sandbox allow-scripts allow-modals; default-src 'none'/);
    expect(ok.headers['content-security-policy']).toContain("connect-src 'none'");

    expect((await newAgent().post('/api/code-preview').set('Origin', env.appOrigin).type('form').send({ html })).status).toBe(401);
    expect((await agent.post('/api/code-preview').type('form').send({ html })).status).toBe(403); // no Origin
    expect((await agent.post('/api/code-preview').set('Origin', 'https://evil.example').type('form').send({ html })).status).toBe(403);
    // Other routes still require the request header.
    expect((await agent.post('/api/students/sign-out').set('Origin', env.appOrigin)).status).toBe(403);
    expect((await agent.post('/api/students/sign-out').set(CSRF_HEADER, '1')).status).toBe(204);
  });
});
