import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeLanguage } from '@test-orbit/shared';
import { CodingPanel } from '@/pages/assessment/CodingPanel';
import { jsonResponse, mockFetch, renderWithProviders } from '@/test/utils';
import type { AssessmentQuestion, RunResult } from '@/types/api';

// The real editor (CodeMirror) has its own test; here a textbox stands in so typing can be simulated.
vi.mock('@/components/code/CodeEditor', () => {
  const Fake = ({ value, onChange, ariaLabel, readOnly }: { value: string; onChange?: (v: string) => void; ariaLabel: string; readOnly?: boolean }) => (
    <textarea aria-label={ariaLabel} value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} />
  );
  return { default: Fake, CodeEditor: Fake };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const question: AssessmentQuestion = {
  id: 'q1',
  position: 2,
  section: 'E',
  sectionTitle: 'Section E',
  sectionPosition: 1,
  type: 'CODING',
  text: 'Print the sum of two numbers.',
  marks: 10,
  negativeMarks: 0,
  options: [],
  coding: {
    languages: ['python3', 'java', 'html', 'xml'],
    starterCode: { python3: '# start\n', java: 'public class Main {}\n', html: '<p>hi</p>\n', xml: '<root/>\n' },
    sqlSetup: null,
    samples: [{ input: '1 2', expectedOutput: '3' }],
    hiddenTestCount: 2,
    timeLimitSeconds: 2,
    memoryLimitMb: 128,
    runsUsed: 0,
  },
};

/** The panel with the answer state the assessment page would keep. */
function Harness({ runner = { enabled: true, maxRunsPerQuestion: 20 }, onChange = () => undefined }: { runner?: { enabled: boolean; maxRunsPerQuestion: number }; onChange?: (code: string, language: CodeLanguage) => void }) {
  const [answer, setAnswer] = useState<{ answerText: string | null; language?: string | null }>();
  return (
    <CodingPanel
      sessionId="s1"
      question={question}
      answer={answer}
      runner={runner}
      disabled={false}
      onChange={(code, language) => {
        onChange(code, language);
        setAnswer({ answerText: code, language });
      }}
    />
  );
}

const passed: RunResult = { index: 0, isSample: true, weight: 1, verdict: 'PASSED', statusText: 'Accepted', input: '1 2', expectedOutput: '3', stdout: '3\n', stderr: '', compileOutput: '', timeMs: 12, memoryKb: 3200 };
const editor = (language = 'Python 3') => screen.findByRole('textbox', { name: `Answer for question 2 (${language})` });

describe('Coding question in the assessment', () => {
  it('shows the sample tests, the hidden test count, the allowed languages and the starter code', async () => {
    renderWithProviders(<Harness />);
    expect(await editor()).toHaveValue('# start\n');
    expect(screen.getByText('1 2')).toBeInTheDocument();
    expect(screen.getByText(/checked against 2 hidden test case/)).toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Python 3', 'Java', 'HTML', 'XML']);
    expect(screen.getByText('20 of 20 runs left')).toBeInTheDocument();
  });

  it('runs the sample tests with the current code and language and shows the verdicts', async () => {
    const calls: unknown[] = [];
    mockFetch({
      'POST /api/assessment/s1/questions/q1/run': (init) => {
        calls.push(JSON.parse(String(init?.body)));
        return jsonResponse({ mode: 'samples', results: [passed], runsUsed: 1, maxRuns: 20 });
      },
    });
    const onChange = vi.fn();
    renderWithProviders(<Harness onChange={onChange} />);
    const box = await editor();
    await userEvent.clear(box);
    await userEvent.type(box, 'print(sum(map(int, input().split())))');
    expect(onChange).toHaveBeenLastCalledWith('print(sum(map(int, input().split())))', 'python3');

    await userEvent.click(screen.getByRole('button', { name: 'Run sample tests' }));
    await waitFor(() => expect(calls).toEqual([{ language: 'python3', sourceCode: 'print(sum(map(int, input().split())))' }]));
    expect(await screen.findByText('1 of 1 test(s) passed')).toBeInTheDocument();
    expect(screen.getByText('Passed')).toBeInTheDocument();
    expect(screen.getByText('12 ms · 3 MB')).toBeInTheDocument();
    expect(screen.getByText('19 of 20 runs left')).toBeInTheDocument();
  });

  it('shows a compilation error once, and a custom input run', async () => {
    const bodies: { customInput?: string }[] = [];
    mockFetch({
      'POST /api/assessment/s1/questions/q1/run': (init) => {
        const body = JSON.parse(String(init?.body));
        bodies.push(body);
        return body.customInput !== undefined
          ? jsonResponse({ mode: 'custom', results: [{ ...passed, verdict: 'RAN', input: body.customInput, expectedOutput: null, stdout: 'HELLO' }], runsUsed: 2, maxRuns: 20 })
          : jsonResponse({ mode: 'samples', results: [{ ...passed, verdict: 'COMPILE_ERROR', stdout: '', compileOutput: "SyntaxError: invalid syntax (line 1)" }], runsUsed: 1, maxRuns: 20 });
      },
    });
    renderWithProviders(<Harness />);
    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Run sample tests' }));
    expect(await screen.findByText('Compilation error')).toBeInTheDocument();
    expect(screen.getByText('SyntaxError: invalid syntax (line 1)')).toBeInTheDocument();
    expect(screen.getByText('0 of 1 test(s) passed')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Custom input' }));
    await userEvent.type(screen.getByLabelText(/Custom input \(standard input\)/), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Run with this input' }));
    expect(await screen.findByText('HELLO')).toBeInTheDocument();
    expect(bodies.at(-1)).toMatchObject({ customInput: 'hello' });
  });

  it('explains when the run limit is reached or the code runner is not available', async () => {
    mockFetch({
      'POST /api/assessment/s1/questions/q1/run': () =>
        jsonResponse({ error: { code: 'RUN_LIMIT_REACHED', message: 'You have used all 20 runs for this question. Your code is still saved.' } }, 409),
    });
    const { unmount } = renderWithProviders(<Harness />);
    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Run sample tests' }));
    expect(await screen.findByText('You have used all 20 runs for this question. Your code is still saved.')).toBeInTheDocument();
    expect(screen.getByText('0 of 20 runs left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run sample tests' })).toBeDisabled();
    unmount();

    renderWithProviders(<Harness runner={{ enabled: false, maxRunsPerQuestion: 20 }} />);
    await editor();
    expect(screen.getByRole('button', { name: 'Run sample tests' })).toBeDisabled();
    expect(screen.getByText(/Running code is not available; your code is saved and reviewed/)).toBeInTheDocument();
  });

  it('keeps the code of each language while switching, and saves the language with it', async () => {
    const onChange = vi.fn();
    renderWithProviders(<Harness onChange={onChange} />);
    const py = await editor();
    await userEvent.clear(py);
    await userEvent.type(py, 'print(1)');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'java');
    expect(await editor('Java')).toHaveValue('public class Main {}\n');
    expect(screen.getByText('The class must be named Main.')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'python3');
    expect(await editor()).toHaveValue('print(1)');
    expect(onChange).toHaveBeenLastCalledWith('print(1)', 'python3');
  });

  it('HTML: previews in a sandboxed frame instead of running', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined);
    renderWithProviders(<Harness />);
    await editor();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'html');
    await editor('HTML');
    expect(screen.queryByRole('button', { name: /Run/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const frame = await screen.findByTitle('HTML preview');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-modals');
    expect(frame).toHaveAttribute('name', 'preview-q1');
    const form = document.querySelector('form[action="/api/code-preview"]') as HTMLFormElement;
    expect(form).toHaveAttribute('target', 'preview-q1');
    expect(form.querySelector('input[name="html"]')).toHaveValue('<p>hi</p>\n');
    await waitFor(() => expect(submit).toHaveBeenCalled());
  });

  it('XML: checks that the document is well-formed', async () => {
    renderWithProviders(<Harness />);
    await editor();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'xml');
    const box = await editor('XML');
    await userEvent.click(screen.getByRole('button', { name: 'Check XML' }));
    expect(await screen.findByText('Well-formed XML.')).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, '<a><b></a>');
    await userEvent.click(screen.getByRole('button', { name: 'Check XML' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Well-formed XML.')).toBeNull();
  });
});
