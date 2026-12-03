/**
 * Coding questions: languages, starter code, output matching and limits shared by the question
 * editor, the assessment page and the server-side code runner (Judge0).
 *
 * Runnable languages are compiled / executed by Judge0 in its sandbox and auto-marked against the
 * question's test cases. HTML is shown as a live preview and XML is checked for well-formedness;
 * both are marked by an admin.
 */
export const CODE_LANGUAGES = ['python3', 'java', 'c', 'cpp', 'csharp', 'ruby', 'r', 'sql', 'kotlin', 'javascript', 'typescript', 'html', 'xml'] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

export const CODE_LANGUAGE_LABELS: Record<CodeLanguage, string> = {
  python3: 'Python 3',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  ruby: 'Ruby',
  r: 'R',
  sql: 'SQL (SQLite)',
  kotlin: 'Kotlin',
  javascript: 'JavaScript (Node.js)',
  typescript: 'TypeScript',
  html: 'HTML',
  xml: 'XML',
};

export const RUNNABLE_LANGUAGES = ['python3', 'java', 'c', 'cpp', 'csharp', 'ruby', 'r', 'sql', 'kotlin', 'javascript', 'typescript'] as const satisfies readonly CodeLanguage[];
export type RunnableLanguage = (typeof RUNNABLE_LANGUAGES)[number];

export function isRunnableLanguage(language: string | null | undefined): language is RunnableLanguage {
  return (RUNNABLE_LANGUAGES as readonly string[]).includes(language ?? '');
}

/** A question's allowed languages; none listed means every language is allowed. */
export function allowedLanguages(codeLanguages: readonly string[] | null | undefined): CodeLanguage[] {
  const listed = (codeLanguages ?? []).filter((l): l is CodeLanguage => (CODE_LANGUAGES as readonly string[]).includes(l));
  return listed.length ? listed : [...CODE_LANGUAGES];
}

/** Starting code shown when a student opens a language (questions may provide their own). */
export const DEFAULT_STARTER_CODE: Record<CodeLanguage, string> = {
  python3: 'import sys\n\ndata = sys.stdin.read()\n# Read the input from `data`, then print your answer.\n',
  java: 'import java.util.*;\n\n// The class must be named Main.\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Write your solution here\n    }\n}\n',
  c: '#include <stdio.h>\n\nint main(void) {\n    // Write your solution here\n    return 0;\n}\n',
  cpp: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n',
  csharp: 'using System;\n\npublic class Program\n{\n    public static void Main()\n    {\n        // Write your solution here\n    }\n}\n',
  ruby: 'input = STDIN.read\n# Write your solution here\n',
  r: 'input <- readLines(file("stdin"))\n# Write your solution here\n',
  sql: '-- Write your SQL query here (SQLite)\n',
  kotlin: 'fun main() {\n    // Read input with readLine() and print your answer\n}\n',
  javascript: "const input = require('fs').readFileSync(0, 'utf8');\n// Write your solution here\n",
  typescript: "// @ts-ignore -- Node.js input\nconst input: string = require('fs').readFileSync(0, 'utf8');\n// Write your solution here\n",
  html: '<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <title>Answer</title>\n  <style>\n  </style>\n</head>\n<body>\n\n  <script>\n  </script>\n</body>\n</html>\n',
  xml: '<?xml version="1.0" encoding="UTF-8"?>\n<root>\n</root>\n',
};

/**
 * How a program's output is compared with a test case's expected output:
 *  • TRIM — ignore trailing spaces on each line and trailing blank lines (default; what most judges do)
 *  • EXACT — byte for byte
 *  • IGNORE_WHITESPACE — any run of spaces / new lines counts as one separator
 *  • NUMBERS — like IGNORE_WHITESPACE, and numbers may differ by up to 1e-6 (e.g. 0.3333333 vs 0.33333333)
 */
export const OUTPUT_MATCH_MODES = ['TRIM', 'EXACT', 'IGNORE_WHITESPACE', 'NUMBERS'] as const;
export type OutputMatchMode = (typeof OUTPUT_MATCH_MODES)[number];

export const OUTPUT_MATCH_LABELS: Record<OutputMatchMode, string> = {
  TRIM: 'Ignore trailing spaces and blank lines',
  EXACT: 'Exact match',
  IGNORE_WHITESPACE: 'Ignore all spacing / line breaks',
  NUMBERS: 'Ignore spacing, numbers within 0.000001',
};

export const CODE_LIMITS = {
  timeLimitSeconds: { min: 1, max: 15, default: 3 },
  memoryLimitMb: { min: 64, max: 512, default: 256 },
  maxTestCases: 30,
  /** Per test-case input / expected output, and the SQL setup script. */
  maxTestText: 20_000,
  maxStarterCode: 20_000,
} as const;

const normalizeNewlines = (s: string) => s.replace(/\r\n?/g, '\n');
const trimLines = (s: string) =>
  normalizeNewlines(s)
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
const tokens = (s: string) => normalizeNewlines(s).split(/\s+/).filter(Boolean);

/** Does `actual` program output match `expected` under the question's matching mode? */
export function outputMatches(actual: string, expected: string, mode: OutputMatchMode): boolean {
  switch (mode) {
    case 'EXACT':
      return actual === expected;
    case 'TRIM':
      return trimLines(actual) === trimLines(expected);
    case 'IGNORE_WHITESPACE':
      return tokens(actual).join(' ') === tokens(expected).join(' ');
    case 'NUMBERS': {
      const a = tokens(actual);
      const e = tokens(expected);
      if (a.length !== e.length) return false;
      return a.every((t, i) => {
        const x = Number(t);
        const y = Number(e[i]);
        if (t === e[i]) return true;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
        return Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y));
      });
    }
  }
}

/** Outcome of running one test case (or a custom input). */
export const RUN_VERDICTS = ['PASSED', 'WRONG_ANSWER', 'COMPILE_ERROR', 'RUNTIME_ERROR', 'TIME_LIMIT', 'RAN', 'RUNNER_ERROR'] as const;
export type RunVerdict = (typeof RUN_VERDICTS)[number];

export const RUN_VERDICT_LABELS: Record<RunVerdict, string> = {
  PASSED: 'Passed',
  WRONG_ANSWER: 'Wrong answer',
  COMPILE_ERROR: 'Compilation error',
  RUNTIME_ERROR: 'Runtime error',
  TIME_LIMIT: 'Time limit exceeded',
  RAN: 'Ran',
  RUNNER_ERROR: 'Could not run',
};
