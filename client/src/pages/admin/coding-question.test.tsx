import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionDetailView } from '@/pages/admin/components/SessionDetailView';
import { QuestionBankPage } from '@/pages/admin/QuestionBankPage';
import { jsonResponse, mockFetch, renderWithProviders } from '@/test/utils';
import type { AdminUser, SessionDetail, SessionQuestionDetail } from '@/types/api';

// A textbox stands in for the code editor (CodeMirror has its own test).
vi.mock('@/components/code/CodeEditor', () => {
  const Fake = ({ value, onChange, ariaLabel }: { value: string; onChange?: (v: string) => void; ariaLabel: string }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange?.(e.target.value)} />
  );
  return { default: Fake, CodeEditor: Fake };
});

afterEach(() => vi.unstubAllGlobals());

// jsdom has no modal <dialog> support; the app's Dialog component only needs these two methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

const ADMIN: AdminUser = { id: 'a1', email: 'admin@gradtwin.com', name: 'Admin', role: 'ADMIN', mustChangePassword: false };
const body = (init: RequestInit | undefined) => JSON.parse(String(init?.body ?? '{}'));
const domainRow = { slug: 'ai-ml', name: 'AI/ML', isActive: true, students: 0, activePaper: null, mcqQuestions: 0, codingQuestions: 0, paperCount: 0, questionCount: 0, assessmentCount: 0 };

function renderBank() {
  return renderWithProviders(
    <Routes>
      <Route element={<Outlet context={ADMIN} />}>
        <Route path="/admin/question-bank" element={<QuestionBankPage />} />
      </Route>
    </Routes>,
    { route: '/admin/question-bank' },
  );
}

const bankMocks = {
  'GET /api/admin/questions': () => jsonResponse({ items: [], total: 0, page: 1, pageSize: 20 }),
  'GET /api/admin/questions/pool-summary': () => jsonResponse({ pools: [], sections: ['A', 'E'] }),
  'GET /api/admin/domains': () => jsonResponse({ items: [domainRow] }),
  'GET /api/admin/questions/code-runner': () => jsonResponse({ enabled: true, provider: 'rapidapi' }),
};

async function openNewCodingQuestion() {
  await userEvent.click(await screen.findByRole('button', { name: 'New question' }));
  const dialog = await screen.findByRole('dialog', { name: 'New question' });
  await userEvent.selectOptions(within(dialog).getByLabelText(/^Domain/), 'ai-ml');
  await userEvent.selectOptions(within(dialog).getByLabelText(/^Type/), 'CODING');
  await userEvent.type(within(dialog).getByLabelText(/^Question text/), 'Print the sum of two numbers.');
  return dialog;
}

describe('Question bank: coding questions', () => {
  it('sets languages and test cases, fills an expected output from a reference solution, and saves', async () => {
    const posts: Record<string, unknown>[] = [];
    const tries: Record<string, unknown>[] = [];
    mockFetch({
      ...bankMocks,
      'POST /api/admin/questions/code-run': (init) => {
        tries.push(body(init));
        return jsonResponse({
          mode: 'tests',
          passed: 1,
          total: 2,
          results: [
            { index: 0, isSample: true, weight: 1, verdict: 'PASSED', statusText: 'Accepted', input: '1 2', expectedOutput: '3', stdout: '3', stderr: '', compileOutput: '', timeMs: 10, memoryKb: 3000 },
            { index: 1, isSample: false, weight: 2, verdict: 'WRONG_ANSWER', statusText: 'Accepted', input: '5 5', expectedOutput: '', stdout: '10', stderr: '', compileOutput: '', timeMs: 10, memoryKb: 3000 },
          ],
        });
      },
      'POST /api/admin/questions': (init) => {
        posts.push(body(init));
        return jsonResponse({ id: 'q1' }, 201);
      },
    });
    renderBank();
    const dialog = await openNewCodingQuestion();

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Python 3' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Java' }));
    // Starter code defaults to the built-in template of the first allowed language.
    expect((within(dialog).getByRole('textbox', { name: 'Starter code (Python 3)' }) as HTMLTextAreaElement).value).toContain('sys.stdin.read()');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add test case' }));
    await userEvent.type(within(dialog).getByLabelText('Input of test 1'), '1 2');
    await userEvent.type(within(dialog).getByLabelText('Expected output of test 1'), '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add test case' }));
    await userEvent.type(within(dialog).getByLabelText('Input of test 2'), '5 5');
    await userEvent.clear(within(dialog).getByLabelText('Weight of test 2'));
    await userEvent.type(within(dialog).getByLabelText('Weight of test 2'), '2');
    expect(within(dialog).getByText(/1 sample \(shown to students\) · 1 hidden/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Try a solution' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run against 2 test case(s)' }));
    await waitFor(() => expect(tries).toHaveLength(1));
    expect(tries[0]).toMatchObject({ language: 'python3', testCases: [{ input: '1 2', expectedOutput: '3', isSample: true }, { input: '5 5', expectedOutput: '', isSample: false }] });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Use output as expected for test 2' }));
    expect(within(dialog).getByLabelText('Expected output of test 2')).toHaveValue('10');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create question' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      type: 'CODING',
      codeLanguages: ['python3', 'java'],
      timeLimitSeconds: 3,
      memoryLimitMb: 256,
      outputMatch: 'TRIM',
      testCases: [
        { input: '1 2', expectedOutput: '3', isSample: true, weight: 1 },
        { input: '5 5', expectedOutput: '10', isSample: false, weight: '2' },
      ],
    });
  }, 20_000); // types a lot of input; allow for a loaded machine

  it('refuses test cases when only HTML / XML are allowed', async () => {
    const posts: unknown[] = [];
    mockFetch({ ...bankMocks, 'POST /api/admin/questions': (init) => (posts.push(body(init)), jsonResponse({ id: 'q1' }, 201)) });
    renderBank();
    const dialog = await openNewCodingQuestion();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'HTML' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add test case' }));
    await userEvent.type(within(dialog).getByLabelText('Expected output of test 1'), 'x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create question' }));
    expect(await within(dialog).findByText(/Test cases need at least one language that can be run/)).toBeInTheDocument();
    expect(posts).toEqual([]);
  });
});

// ───────────────────────── Review: automatic marking ─────────────────────────

const codingQuestion = (extra: Partial<SessionQuestionDetail> = {}): SessionQuestionDetail => ({
  id: 'sq1',
  questionId: 'q1',
  externalRef: null,
  position: 1,
  section: 'E',
  sectionTitle: 'Section E',
  sectionPosition: 1,
  type: 'CODING',
  difficulty: 'MEDIUM',
  text: 'Print the sum.',
  marks: 10,
  negativeMarks: 0,
  options: [],
  answered: true,
  selectedOptionId: null,
  answerText: 'print(sum(map(int, input().split())))',
  language: 'python3',
  runCount: 3,
  savedAt: '2026-12-02T10:00:00Z',
  isCorrect: null,
  marksAwarded: 7.5,
  evaluatedAt: '2026-12-02T10:05:00Z',
  evaluatedBy: null,
  evaluatorComment: 'Auto-evaluated: 2/3 test case(s) passed',
  autoEvaluation: {
    status: 'DONE',
    attempts: 0,
    result: {
      passed: 2,
      total: 3,
      marksAwarded: 7.5,
      evaluatedAt: '2026-12-02T10:05:00Z',
      tests: [
        { index: 0, isSample: true, weight: 1, verdict: 'PASSED', statusText: 'Accepted', input: '1 2', expectedOutput: '3', stdout: '3', stderr: '', compileOutput: '', timeMs: 11, memoryKb: 3000 },
        { index: 1, isSample: false, weight: 2, verdict: 'PASSED', statusText: 'Accepted', input: '10 20 30', expectedOutput: '60', stdout: '60', stderr: '', compileOutput: '', timeMs: 12, memoryKb: 3000 },
        { index: 2, isSample: false, weight: 1, verdict: 'WRONG_ANSWER', statusText: 'Accepted', input: '5', expectedOutput: '6', stdout: '5', stderr: '', compileOutput: '', timeMs: 9, memoryKb: 3000 },
      ],
    },
  },
  ...extra,
});

const session = (q: SessionQuestionDetail): SessionDetail => ({
  id: 's1',
  status: 'SUBMITTED',
  statusLabel: 'Submitted',
  attemptNumber: 1,
  paper: { id: 'p1', name: 'AI/ML Round 1', domainName: 'AI/ML', negativeMarkingEnabled: false },
  durationMinutes: 30,
  timeAdjustmentMinutes: 0,
  startedAt: '2026-12-02T09:30:00Z',
  deadlineAt: null,
  submittedAt: '2026-12-02T10:00:00Z',
  finalizedAt: '2026-12-02T10:00:00Z',
  submissionReason: 'student',
  interruptedAt: null,
  terminatedAt: null,
  terminationReason: null,
  lastHeartbeatAt: null,
  lastAnswerSavedAt: null,
  lastQuestionPosition: 1,
  resumeCount: 0,
  remainingMs: 0,
  timeUsedMs: 30 * 60_000,
  scores: { mcqScore: 0, mcqMaxScore: 0, codingScore: q.marksAwarded, codingMaxScore: 10, totalScore: q.marksAwarded, maxScore: 10, evaluationStatus: 'COMPLETE' },
  answeredCount: 1,
  totalQuestions: 1,
  sections: [{ key: 'E', title: 'Section E', total: 1, answered: 1, mcqScore: 0, mcqMax: 0, codingScore: q.marksAwarded ?? 0, codingMax: 10, pending: 0 }],
  questions: [q],
  events: [],
  reentryRequests: [],
});

describe('Assessment review: coding answers', () => {
  it('shows the language, runs, and every test result (hidden ones too); admins can re-run the tests', async () => {
    const reruns: string[] = [];
    mockFetch({
      'POST /api/admin/assessments/s1/questions/sq1/auto-evaluate': (_i, url) => {
        reruns.push(url);
        return jsonResponse(session(codingQuestion({ marksAwarded: 10 })));
      },
    });
    const onChanged = vi.fn();
    renderWithProviders(<SessionDetailView session={session(codingQuestion())} admin={ADMIN} onChanged={onChanged} />);
    expect(screen.getByText('Python 3')).toBeInTheDocument();
    expect(screen.getByText('Ran the code 3 time(s) during the assessment')).toBeInTheDocument();
    expect(screen.getByText(/Automatic marking: 2\/3 test case\(s\) passed → 7.5 marks/)).toBeInTheDocument();
    expect(screen.getByText('sample · weight 1')).toBeInTheDocument();
    expect(screen.getAllByText(/hidden · weight/)).toHaveLength(2);
    expect(screen.getByText('Wrong answer')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Re-run tests' }));
    await waitFor(() => expect(reruns).toHaveLength(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('explains queued and failed automatic marking; reviewers cannot re-run', () => {
    const { unmount } = renderWithProviders(
      <SessionDetailView session={session(codingQuestion({ marksAwarded: null, autoEvaluation: { status: 'PENDING', attempts: 0, result: null } }))} admin={ADMIN} onChanged={() => undefined} />,
    );
    expect(screen.getByText(/Automatic marking in progress/)).toBeInTheDocument();
    unmount();
    renderWithProviders(
      <SessionDetailView
        session={session(codingQuestion({ marksAwarded: null, autoEvaluation: { status: 'FAILED', attempts: 6, result: { error: 'The code runner could not be reached. A reviewer needs to mark this answer.' } } }))}
        admin={{ ...ADMIN, role: 'REVIEWER' }}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByText(/Automatic marking was not possible: The code runner could not be reached/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Re-run tests' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Enter marks' })).toBeInTheDocument(); // manual review as before
  });
});
