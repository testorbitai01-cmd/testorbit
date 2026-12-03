import { Suspense, lazy, useRef, useState } from 'react';
import { CheckCircle2, CircleX, Eye, FileCode2, Play, TerminalSquare } from 'lucide-react';
import { CODE_LANGUAGE_LABELS, DEFAULT_STARTER_CODE, MAX_ANSWER_TEXT, RUN_VERDICT_LABELS, isRunnableLanguage, type CodeLanguage } from '@test-orbit/shared';
import { Button } from '@/components/ui/Button';
import { Select, Textarea } from '@/components/ui/Form';
import { Alert, LoadingState } from '@/components/ui/States';
import { ApiError, api } from '@/services/api';
import type { AssessmentQuestion, RunResult } from '@/types/api';
import { cn } from '@/utils/format';

// The editor (CodeMirror) is only downloaded when a coding question is shown.
const CodeEditor = lazy(() => import('@/components/code/CodeEditor'));

interface RunResponse {
  mode: 'samples' | 'custom';
  results: RunResult[];
  runsUsed: number;
  maxRuns: number;
}

/**
 * A coding question in the assessment: language, editor, sample tests and "Run" (on the code
 * runner, sample tests only — hidden tests run after submission). HTML gets a sandboxed live
 * preview and XML a well-formedness check; both are marked by an admin.
 */
export function CodingPanel({
  sessionId,
  question,
  answer,
  onChange,
  disabled,
  runner,
}: {
  sessionId: string;
  question: AssessmentQuestion;
  answer: { answerText: string | null; language?: string | null } | undefined;
  onChange: (code: string, language: CodeLanguage) => void;
  disabled: boolean;
  runner: { enabled: boolean; maxRunsPerQuestion: number };
}) {
  const coding = question.coding!;
  const savedLanguage = coding.languages.find((l) => l === answer?.language);
  const [language, setLanguage] = useState<CodeLanguage>(savedLanguage ?? coding.languages[0]!);
  const starter = (l: CodeLanguage) => coding.starterCode[l] ?? DEFAULT_STARTER_CODE[l];
  // Code per language while switching (only the current language's code is the saved answer).
  const drafts = useRef(new Map<CodeLanguage, string>());
  const code = answer?.answerText != null && (answer.language ?? language) === language ? answer.answerText : (drafts.current.get(language) ?? starter(language));

  const [runsUsed, setRunsUsed] = useState(coding.runsUsed);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<RunResponse | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [xmlCheck, setXmlCheck] = useState<{ ok: boolean; message: string } | null>(null);
  const previewForm = useRef<HTMLFormElement>(null);
  const [previewShown, setPreviewShown] = useState(false);

  const runnable = isRunnableLanguage(language);
  const runsLeft = Math.max(0, runner.maxRunsPerQuestion - runsUsed);

  const switchLanguage = (next: CodeLanguage) => {
    drafts.current.set(language, code);
    setLanguage(next);
    setRun(null);
    setRunError(null);
    setXmlCheck(null);
    setPreviewShown(false);
    // Save the switch only if the student already wrote something for the new language.
    const draft = drafts.current.get(next);
    if (draft !== undefined && draft !== starter(next)) onChange(draft, next);
  };

  const doRun = async (custom: boolean) => {
    setRunning(true);
    setRunError(null);
    try {
      const res = await api.post<RunResponse>(`/assessment/${sessionId}/questions/${question.id}/run`, {
        language,
        sourceCode: code,
        ...(custom ? { customInput } : {}),
      });
      setRun(res);
      setRunsUsed(res.runsUsed);
    } catch (e) {
      setRun(null);
      setRunError(e instanceof ApiError ? e.message : 'Could not run your code. Try again.');
      if (e instanceof ApiError && e.code === 'RUN_LIMIT_REACHED') setRunsUsed(runner.maxRunsPerQuestion);
    } finally {
      setRunning(false);
    }
  };

  const checkXml = () => {
    const doc = new DOMParser().parseFromString(code, 'application/xml');
    const error = doc.getElementsByTagName('parsererror')[0];
    setXmlCheck(error ? { ok: false, message: (error.textContent ?? 'The XML is not well-formed').trim().slice(0, 500) } : { ok: true, message: 'Well-formed XML.' });
  };

  return (
    <div className="space-y-4">
      {(coding.samples.length > 0 || coding.hiddenTestCount > 0) && (
        <div className="space-y-2">
          {coding.samples.map((s, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-2">
              <IoBlock label={`Sample input ${coding.samples.length > 1 ? i + 1 : ''}`} text={s.input} />
              <IoBlock label={`Expected output ${coding.samples.length > 1 ? i + 1 : ''}`} text={s.expectedOutput} />
            </div>
          ))}
          {coding.hiddenTestCount > 0 && (
            <p className="text-xs text-ink-muted">After you submit, your code is also checked against {coding.hiddenTestCount} hidden test case(s).</p>
          )}
        </div>
      )}
      {language === 'sql' && coding.sqlSetup && (
        <details className="rounded-lg border border-line bg-canvas/60 p-3 text-sm">
          <summary className="cursor-pointer font-medium text-ink">Database tables (created before your query runs)</summary>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap font-mono text-xs text-ink">{coding.sqlSetup}</pre>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium text-ink">
          <FileCode2 className="size-4 text-ink-subtle" /> Language
          <Select aria-label="Language" className="h-9 w-auto min-w-44" value={language} disabled={disabled} onChange={(e) => switchLanguage(e.target.value as CodeLanguage)}>
            {coding.languages.map((l) => (
              <option key={l} value={l}>
                {CODE_LANGUAGE_LABELS[l]}
              </option>
            ))}
          </Select>
        </label>
        {language === 'java' && <span className="text-xs text-ink-muted">The class must be named Main.</span>}
        <span className="ml-auto text-xs tabular-nums text-ink-subtle">
          {code.length.toLocaleString()} / {MAX_ANSWER_TEXT.toLocaleString()}
        </span>
      </div>

      <Suspense fallback={<LoadingState />}>
        <CodeEditor key={language} value={code} language={language} readOnly={disabled} ariaLabel={`Answer for question ${question.position} (${CODE_LANGUAGE_LABELS[language]})`} onChange={(v) => onChange(v, language)} />
      </Suspense>

      <div className="flex flex-wrap items-center gap-2">
        {runnable ? (
          <>
            <Button icon={<Play className="size-4" />} onClick={() => void doRun(false)} loading={running && !customOpen} disabled={disabled || running || !runner.enabled || runsLeft === 0}>
              {coding.samples.length ? 'Run sample tests' : 'Run'}
            </Button>
            <Button variant="secondary" icon={<TerminalSquare className="size-4" />} onClick={() => setCustomOpen((o) => !o)} disabled={disabled || !runner.enabled}>
              Custom input
            </Button>
            <span className="text-xs text-ink-muted">{runner.enabled ? `${runsLeft} of ${runner.maxRunsPerQuestion} runs left` : 'Running code is not available; your code is saved and reviewed.'}</span>
          </>
        ) : language === 'html' ? (
          <Button
            variant="secondary"
            icon={<Eye className="size-4" />}
            disabled={disabled}
            onClick={() => {
              setPreviewShown(true);
              // Submit after the iframe is in the page.
              setTimeout(() => previewForm.current?.submit(), 0);
            }}
          >
            Preview
          </Button>
        ) : (
          <Button variant="secondary" icon={<CheckCircle2 className="size-4" />} disabled={disabled} onClick={checkXml}>
            Check XML
          </Button>
        )}
      </div>

      {runnable && customOpen && (
        <div className="space-y-2 rounded-lg border border-line p-3">
          <label className="block text-sm font-medium text-ink" htmlFor={`custom-${question.id}`}>
            Custom input (standard input{language === 'sql' ? ': extra SQL run before your query' : ''})
          </label>
          <Textarea id={`custom-${question.id}`} rows={3} className="font-mono text-[13px]" value={customInput} onChange={(e) => setCustomInput(e.target.value)} />
          <Button size="sm" icon={<Play className="size-4" />} onClick={() => void doRun(true)} loading={running && customOpen} disabled={disabled || running || runsLeft === 0}>
            Run with this input
          </Button>
        </div>
      )}

      {runError && <Alert tone="danger">{runError}</Alert>}
      {run && <RunResults run={run} />}

      {language === 'html' && previewShown && (
        <div className="overflow-hidden rounded-lg border border-line">
          <p className="border-b border-line bg-canvas px-3 py-1.5 text-xs text-ink-muted">Preview (runs in a sandbox, without network access)</p>
          <iframe name={`preview-${question.id}`} title="HTML preview" sandbox="allow-scripts allow-modals" className="h-80 w-full bg-white" />
        </div>
      )}
      {language === 'html' && (
        <form ref={previewForm} method="post" action="/api/code-preview" target={`preview-${question.id}`} className="hidden">
          <input type="hidden" name="html" value={code} readOnly />
        </form>
      )}
      {xmlCheck && <Alert tone={xmlCheck.ok ? 'success' : 'danger'}>{xmlCheck.message}</Alert>}
    </div>
  );
}

function IoBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-canvas/60">
      <p className="border-b border-line px-3 py-1 text-xs font-medium text-ink-muted">{label}</p>
      <pre className="max-h-40 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap text-ink">{text === '' ? '(empty)' : text}</pre>
    </div>
  );
}

/** Results of a Run: per sample test (verdict, input, expected and actual output) or the custom run's output. */
export function RunResults({ run }: { run: { mode: string; results: RunResult[] } }) {
  const compile = run.results.find((r) => r.verdict === 'COMPILE_ERROR');
  const passed = run.results.filter((r) => r.verdict === 'PASSED').length;
  return (
    <div className="space-y-2 rounded-lg border border-line p-3" aria-live="polite">
      {run.mode !== 'custom' && (
        <p className={cn('flex items-center gap-1.5 text-sm font-semibold', passed === run.results.length ? 'text-emerald-700' : 'text-red-700')}>
          {passed === run.results.length ? <CheckCircle2 className="size-4" /> : <CircleX className="size-4" />}
          {passed} of {run.results.length} test(s) passed
        </p>
      )}
      {compile ? (
        <Output label="Compilation error" text={compile.compileOutput || compile.stderr} danger />
      ) : (
        run.results.map((r) => (
          <div key={r.index} className="space-y-1.5 border-t border-line pt-2 first:border-t-0 first:pt-0">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium text-ink">{run.mode === 'custom' ? 'Output' : `Test ${r.index + 1}`}</span>
              <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', r.verdict === 'PASSED' || r.verdict === 'RAN' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700')}>
                {RUN_VERDICT_LABELS[r.verdict]}
              </span>
              {r.timeMs != null && (
                <span className="text-xs text-ink-subtle">
                  {r.timeMs} ms{r.memoryKb != null ? ` · ${Math.round(r.memoryKb / 1024)} MB` : ''}
                </span>
              )}
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              {run.mode !== 'custom' && <Output label="Input" text={r.input} />}
              {r.expectedOutput !== null && <Output label="Expected output" text={r.expectedOutput} />}
              <Output label="Your output" text={r.stdout} />
            </div>
            {r.stderr && <Output label="Error output" text={r.stderr} danger />}
          </div>
        ))
      )}
    </div>
  );
}

function Output({ label, text, danger }: { label: string; text: string; danger?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <pre className={cn('mt-0.5 max-h-48 overflow-auto rounded-md px-2.5 py-1.5 font-mono text-xs whitespace-pre-wrap', danger ? 'bg-red-50 text-red-800' : 'bg-canvas text-ink')}>
        {text === '' ? '(empty)' : text}
      </pre>
    </div>
  );
}
