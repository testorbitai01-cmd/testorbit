import { Suspense, lazy, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowDownToLine, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  CODE_LANGUAGES,
  CODE_LANGUAGE_LABELS,
  CODE_LIMITS,
  DEFAULT_STARTER_CODE,
  OUTPUT_MATCH_LABELS,
  OUTPUT_MATCH_MODES,
  allowedLanguages,
  isRunnableLanguage,
  type CodeLanguage,
  type OutputMatchMode,
} from '@test-orbit/shared';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/Form';
import { Alert, LoadingState } from '@/components/ui/States';
import { RunResults } from '@/pages/assessment/CodingPanel';
import { api, errorMessage } from '@/services/api';
import type { RunResult } from '@/types/api';

const CodeEditor = lazy(() => import('@/components/code/CodeEditor'));

export interface CodingDraft {
  codeLanguages: CodeLanguage[];
  starterCode: Partial<Record<CodeLanguage, string>>;
  sqlSetup: string | null;
  timeLimitSeconds: number;
  memoryLimitMb: number;
  outputMatch: OutputMatchMode;
  testCases: { input: string; expectedOutput: string; isSample: boolean; weight: number }[];
}

export const emptyCodingDraft = (): CodingDraft => ({
  codeLanguages: [],
  starterCode: {},
  sqlSetup: null,
  timeLimitSeconds: CODE_LIMITS.timeLimitSeconds.default,
  memoryLimitMb: CODE_LIMITS.memoryLimitMb.default,
  outputMatch: 'TRIM',
  testCases: [],
});

/** Coding-question settings in the question editor. */
export function CodingQuestionFields({ value, onChange, errors }: { value: CodingDraft; onChange: (patch: Partial<CodingDraft>) => void; errors: Record<string, string> }) {
  const languages = allowedLanguages(value.codeLanguages);
  const [starterLanguage, setStarterLanguage] = useState<CodeLanguage>(languages[0]!);
  const shownStarter = languages.includes(starterLanguage) ? starterLanguage : languages[0]!;

  const toggleLanguage = (l: CodeLanguage) => {
    const next = value.codeLanguages.includes(l) ? value.codeLanguages.filter((x) => x !== l) : [...value.codeLanguages, l];
    // Keep the list in the standard order.
    onChange({ codeLanguages: CODE_LANGUAGES.filter((x) => next.includes(x)) });
  };
  const setStarter = (l: CodeLanguage, code: string) => {
    const next = { ...value.starterCode };
    if (code === DEFAULT_STARTER_CODE[l]) delete next[l];
    else next[l] = code;
    onChange({ starterCode: next });
  };
  const setTest = (i: number, patch: Partial<CodingDraft['testCases'][number]>) => onChange({ testCases: value.testCases.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const samples = value.testCases.filter((t) => t.isSample).length;

  return (
    <div className="space-y-5 rounded-xl border border-line bg-canvas/40 p-4">
      <fieldset>
        <legend className="text-sm font-medium text-ink">Languages students may use</legend>
        <p className="text-xs text-ink-muted">None selected = every language. HTML is previewed and XML is checked; answers in those two are marked by an admin.</p>
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
          {CODE_LANGUAGES.map((l) => (
            <Checkbox key={l} label={CODE_LANGUAGE_LABELS[l]} checked={value.codeLanguages.includes(l)} onChange={() => toggleLanguage(l)} />
          ))}
        </div>
        {errors.codeLanguages && <p className="mt-1 text-xs font-medium text-red-600">{errors.codeLanguages}</p>}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Time limit (seconds)" error={errors.timeLimitSeconds} hint={`${CODE_LIMITS.timeLimitSeconds.min}–${CODE_LIMITS.timeLimitSeconds.max}, per test case`}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="number"
              step="0.5"
              min={CODE_LIMITS.timeLimitSeconds.min}
              max={CODE_LIMITS.timeLimitSeconds.max}
              value={value.timeLimitSeconds}
              onChange={(e) => onChange({ timeLimitSeconds: e.target.value as unknown as number })}
            />
          )}
        </Field>
        <Field label="Memory limit (MB)" error={errors.memoryLimitMb} hint={`${CODE_LIMITS.memoryLimitMb.min}–${CODE_LIMITS.memoryLimitMb.max}`}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="number"
              step="32"
              min={CODE_LIMITS.memoryLimitMb.min}
              max={CODE_LIMITS.memoryLimitMb.max}
              value={value.memoryLimitMb}
              onChange={(e) => onChange({ memoryLimitMb: e.target.value as unknown as number })}
            />
          )}
        </Field>
        <Field label="Compare output">
          {({ id }) => (
            <Select id={id} value={value.outputMatch} onChange={(e) => onChange({ outputMatch: e.target.value as OutputMatchMode })}>
              {OUTPUT_MATCH_MODES.map((m) => (
                <option key={m} value={m}>
                  {OUTPUT_MATCH_LABELS[m]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {languages.includes('sql') && (
        <Field label="SQL setup (SQLite)" error={errors.sqlSetup} hint="CREATE TABLE / INSERT statements run before every test. Students see this. A test case's input is extra SQL run after it.">
          {({ id, describedBy }) => (
            <Textarea id={id} aria-describedby={describedBy} rows={4} className="font-mono text-[13px]" value={value.sqlSetup ?? ''} onChange={(e) => onChange({ sqlSetup: e.target.value })} />
          )}
        </Field>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-ink">Starter code</span>
          <Select aria-label="Starter code language" className="h-8 w-auto" value={shownStarter} onChange={(e) => setStarterLanguage(e.target.value as CodeLanguage)}>
            {languages.map((l) => (
              <option key={l} value={l}>
                {CODE_LANGUAGE_LABELS[l]}
                {value.starterCode[l] !== undefined ? ' (custom)' : ''}
              </option>
            ))}
          </Select>
          {value.starterCode[shownStarter] !== undefined && (
            <Button variant="ghost" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => setStarter(shownStarter, DEFAULT_STARTER_CODE[shownStarter])}>
              Use default template
            </Button>
          )}
        </div>
        <Suspense fallback={<LoadingState />}>
          <CodeEditor
            key={`starter-${shownStarter}`}
            language={shownStarter}
            minHeight={140}
            ariaLabel={`Starter code (${CODE_LANGUAGE_LABELS[shownStarter]})`}
            value={value.starterCode[shownStarter] ?? DEFAULT_STARTER_CODE[shownStarter]}
            onChange={(code) => setStarter(shownStarter, code)}
          />
        </Suspense>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-ink">
          Test cases <span className="font-normal text-ink-muted">· {samples} sample (shown to students) · {value.testCases.length - samples} hidden</span>
        </legend>
        <p className="text-xs text-ink-muted">
          Answers are run against every test case after submission; marks are split by weight. Without test cases the answer is marked by a reviewer.
        </p>
        {errors.testCases && <p className="text-xs font-medium text-red-600">{errors.testCases}</p>}
        {value.testCases.map((t, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-line bg-white p-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-semibold text-ink">Test {i + 1}</span>
              <Checkbox label="Sample (visible to students)" checked={t.isSample} onChange={(e) => setTest(i, { isSample: e.target.checked })} />
              <label className="flex items-center gap-1.5 text-sm text-ink">
                Weight
                <Input aria-label={`Weight of test ${i + 1}`} type="number" min={1} max={100} className="h-8 w-20" value={t.weight} onChange={(e) => setTest(i, { weight: e.target.value as unknown as number })} />
              </label>
              <Button variant="ghost" size="sm" className="ml-auto" aria-label={`Remove test ${i + 1}`} icon={<Trash2 className="size-4" />} onClick={() => onChange({ testCases: value.testCases.filter((_, j) => j !== i) })} />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Textarea aria-label={`Input of test ${i + 1}`} rows={3} placeholder="Input (standard input)" className="font-mono text-[13px]" value={t.input} onChange={(e) => setTest(i, { input: e.target.value })} />
              <Textarea
                aria-label={`Expected output of test ${i + 1}`}
                rows={3}
                placeholder="Expected output"
                className="font-mono text-[13px]"
                value={t.expectedOutput}
                invalid={Boolean(errors[`testCases.${i}.expectedOutput`])}
                onChange={(e) => setTest(i, { expectedOutput: e.target.value })}
              />
            </div>
            {Object.entries(errors)
              .filter(([k]) => k.startsWith(`testCases.${i}.`))
              .map(([k, m]) => (
                <p key={k} className="text-xs font-medium text-red-600">
                  {m}
                </p>
              ))}
          </div>
        ))}
        {value.testCases.length < CODE_LIMITS.maxTestCases && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Plus className="size-4" />}
            onClick={() => onChange({ testCases: [...value.testCases, { input: '', expectedOutput: '', isSample: value.testCases.length === 0, weight: 1 }] })}
          >
            Add test case
          </Button>
        )}
      </fieldset>

      <TrySolution value={value} languages={languages.filter((l) => isRunnableLanguage(l))} onUseOutput={(i, out) => setTest(i, { expectedOutput: out })} />
    </div>
  );
}

interface TryResponse {
  mode: 'tests' | 'custom';
  results: RunResult[];
  passed?: number;
  total?: number;
}

/** Run a reference solution against the test cases (unsaved ones too) to check them or fill in expected outputs. */
function TrySolution({ value, languages, onUseOutput }: { value: CodingDraft; languages: CodeLanguage[]; onUseOutput: (index: number, output: string) => void }) {
  const runner = useQuery({ queryKey: ['admin', 'code-runner'], queryFn: () => api.get<{ enabled: boolean }>('/admin/questions/code-runner'), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState<CodeLanguage | undefined>(languages[0]);
  const lang = language && languages.includes(language) ? language : languages[0];
  // The solution per language, starting from the question's starter code.
  const [codes, setCodes] = useState<Partial<Record<CodeLanguage, string>>>({});
  const code = lang ? (codes[lang] ?? value.starterCode[lang] ?? DEFAULT_STARTER_CODE[lang]) : '';
  const tryIt = useMutation({
    mutationFn: () =>
      api.post<TryResponse>('/admin/questions/code-run', {
        language: lang,
        sourceCode: code,
        sqlSetup: value.sqlSetup,
        timeLimitSeconds: value.timeLimitSeconds,
        memoryLimitMb: value.memoryLimitMb,
        outputMatch: value.outputMatch,
        testCases: value.testCases,
      }),
  });
  if (languages.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <Button variant="secondary" size="sm" icon={<Play className="size-4" />} onClick={() => setOpen((o) => !o)}>
        Try a solution
      </Button>
      {open && (
        <div className="space-y-2">
          {runner.data && !runner.data.enabled && (
            <Alert tone="warn">The code runner is not set up on this server (JUDGE0_URL / JUDGE0_RAPIDAPI_KEY in .env), so code cannot be run yet.</Alert>
          )}
          <p className="text-xs text-ink-muted">Runs your solution against every test case below, hidden ones included. Use a result to fill in a test&apos;s expected output.</p>
          <Select aria-label="Solution language" className="h-8 w-auto" value={lang} onChange={(e) => setLanguage(e.target.value as CodeLanguage)}>
            {languages.map((l) => (
              <option key={l} value={l}>
                {CODE_LANGUAGE_LABELS[l]}
              </option>
            ))}
          </Select>
          <Suspense fallback={<LoadingState />}>
            <CodeEditor key={`try-${lang}`} language={lang!} minHeight={160} ariaLabel="Reference solution" value={code} onChange={(c) => setCodes((all) => ({ ...all, [lang!]: c }))} />
          </Suspense>
          <Button size="sm" icon={<Play className="size-4" />} loading={tryIt.isPending} disabled={!runner.data?.enabled} onClick={() => tryIt.mutate()}>
            Run against {value.testCases.length ? `${value.testCases.length} test case(s)` : 'empty input'}
          </Button>
          {tryIt.error && <Alert tone="danger">{errorMessage(tryIt.error)}</Alert>}
          {tryIt.data && (
            <>
              <RunResults run={{ mode: tryIt.data.mode === 'custom' ? 'custom' : 'samples', results: tryIt.data.results }} />
              {tryIt.data.mode === 'tests' && (
                <div className="flex flex-wrap gap-2">
                  {tryIt.data.results.map((r) =>
                    r.verdict !== 'COMPILE_ERROR' && r.verdict !== 'RUNNER_ERROR' && r.stdout !== value.testCases[r.index]?.expectedOutput ? (
                      <Button key={r.index} variant="ghost" size="sm" icon={<ArrowDownToLine className="size-4" />} onClick={() => onUseOutput(r.index, r.stdout)}>
                        Use output as expected for test {r.index + 1}
                      </Button>
                    ) : null,
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
