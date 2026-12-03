/**
 * Judge0 client (https://judge0.com): runs untrusted code in Judge0's sandbox, never on this server.
 * Works with RapidAPI-hosted Judge0 CE (JUDGE0_URL + JUDGE0_RAPIDAPI_KEY) and self-hosted Judge0
 * (JUDGE0_URL + optional JUDGE0_AUTH_TOKEN) — same API, only the address and key differ.
 *
 * Submissions go in batches (fewer requests: the RapidAPI plans count requests) and the results are
 * polled until every program has finished.
 */
import { RUNNABLE_LANGUAGES, type RunnableLanguage } from '@test-orbit/shared';
import { env } from '../config/env.js';

export interface Judge0Config {
  url: string;
  headers: Record<string, string>;
  provider: 'rapidapi' | 'self-hosted';
}

let override: Judge0Config | null | undefined;
let pollDefaults: PollOptions = {};

/** Tests point the client at a fake Judge0 (or switch it off) and poll it quickly. */
export function setJudge0ConfigForTests(config: Judge0Config | null | undefined, poll: PollOptions = {}): void {
  override = config;
  pollDefaults = poll;
  languageCache = null;
}

export function judge0Config(): Judge0Config | null {
  if (override !== undefined) return override;
  if (!env.JUDGE0_URL) return null;
  const url = env.JUDGE0_URL.replace(/\/+$/, '');
  const host = new URL(url).host;
  const isRapidApi = host.endsWith('rapidapi.com');
  if (isRapidApi && !env.JUDGE0_RAPIDAPI_KEY) return null; // the RapidAPI gateway rejects every request without a key
  const headers: Record<string, string> = {};
  if (env.JUDGE0_RAPIDAPI_KEY) {
    headers['X-RapidAPI-Key'] = env.JUDGE0_RAPIDAPI_KEY;
    headers['X-RapidAPI-Host'] = env.JUDGE0_RAPIDAPI_HOST ?? host;
  }
  if (env.JUDGE0_AUTH_TOKEN) headers['X-Auth-Token'] = env.JUDGE0_AUTH_TOKEN;
  return { url, headers, provider: isRapidApi ? 'rapidapi' : 'self-hosted' };
}

export type RunnerErrorKind = 'NOT_CONFIGURED' | 'LIMIT' | 'UNAVAILABLE';

/** The code runner could not run the code (not a problem with the student's program). */
export class RunnerError extends Error {
  constructor(
    public readonly kind: RunnerErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'RunnerError';
  }
}

const REQUEST_TIMEOUT_MS = 20_000;

async function call<T>(config: Judge0Config, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.url}${path}`, {
      method: init.method ?? 'GET',
      headers: { ...config.headers, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new RunnerError('UNAVAILABLE', `The code runner could not be reached (${(e as Error).name === 'TimeoutError' ? 'timed out' : (e as Error).message})`);
  }
  if (!res.ok) {
    // Keep the provider's own reason (e.g. RapidAPI: "You are not subscribed to this API.").
    const text = await res.text().catch(() => '');
    let reason = text.slice(0, 200);
    try {
      const body = JSON.parse(text) as { message?: string; error?: string };
      reason = body.message ?? body.error ?? reason;
    } catch {
      // not JSON
    }
    if (res.status === 429) throw new RunnerError('LIMIT', `The code runner is busy or its request limit has been reached (${reason || 'too many requests'}). Try again shortly.`);
    if (res.status === 401 || res.status === 403) {
      throw new RunnerError('UNAVAILABLE', `The code runner refused the request: ${reason || 'access denied'}. Check JUDGE0_RAPIDAPI_KEY / JUDGE0_AUTH_TOKEN and the Judge0 subscription.`);
    }
    throw new RunnerError('UNAVAILABLE', `The code runner returned an error (${res.status})${reason ? `: ${reason}` : ''}`);
  }
  return (await res.json()) as T;
}

// ───────────────────────── Languages ─────────────────────────

/**
 * Judge0 language ids differ between Judge0 versions, so they are looked up by name (newest
 * version wins) and cached; these ids from Judge0 CE 1.13 are the fallback.
 */
const FALLBACK_IDS: Record<RunnableLanguage, number> = {
  python3: 71,
  java: 62,
  c: 50,
  cpp: 54,
  csharp: 51,
  ruby: 72,
  r: 80,
  sql: 82,
  kotlin: 78,
  javascript: 63,
  typescript: 74,
};

const NAME_PATTERNS: Record<RunnableLanguage, RegExp> = {
  python3: /^Python \(3\./,
  java: /^Java \((?!FX)/,
  c: /^C \(GCC/,
  cpp: /^C\+\+ \(GCC/,
  csharp: /^C# \(Mono/,
  ruby: /^Ruby \(/,
  r: /^R \(/,
  sql: /^SQL \(SQLite/,
  kotlin: /^Kotlin \(/,
  javascript: /^JavaScript \(Node\.js/,
  typescript: /^TypeScript \(/,
};

/** "Python (3.11.2)" → [3, 11, 2]; compares versions numerically. */
const versionOf = (name: string) => (name.match(/\(([^)]*)\)/)?.[1]?.match(/\d+/g) ?? []).map(Number);
const newer = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/** Pick the newest Judge0 language for each of ours from a /languages listing. */
export function mapLanguageIds(list: { id: number; name: string }[]): Record<RunnableLanguage, number> {
  const ids = { ...FALLBACK_IDS };
  for (const lang of RUNNABLE_LANGUAGES) {
    let best: { id: number; version: number[] } | null = null;
    for (const l of list) {
      if (!NAME_PATTERNS[lang].test(l.name)) continue;
      const version = versionOf(l.name);
      if (!best || newer(version, best.version)) best = { id: l.id, version };
    }
    if (best) ids[lang] = best.id;
  }
  return ids;
}

let languageCache: { ids: Record<RunnableLanguage, number>; at: number } | null = null;
const LANGUAGE_CACHE_MS = 6 * 60 * 60 * 1000;

export async function judge0LanguageIds(config: Judge0Config): Promise<Record<RunnableLanguage, number>> {
  if (languageCache && Date.now() - languageCache.at < LANGUAGE_CACHE_MS) return languageCache.ids;
  try {
    const list = await call<{ id: number; name: string }[]>(config, '/languages');
    languageCache = { ids: mapLanguageIds(list), at: Date.now() };
  } catch (e) {
    if (e instanceof RunnerError && e.kind === 'LIMIT') throw e;
    // Listing failed but submissions may still work: use the well-known ids (retry the listing later).
    languageCache = { ids: { ...FALLBACK_IDS }, at: Date.now() - LANGUAGE_CACHE_MS + 5 * 60 * 1000 };
  }
  return languageCache.ids;
}

// ───────────────────────── Submissions ─────────────────────────

export interface Judge0Submission {
  language: RunnableLanguage;
  sourceCode: string;
  stdin: string;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
}

export interface Judge0Result {
  /** Judge0 status id: 3 accepted (ran), 5 time limit, 6 compilation error, 7–12 runtime errors, 13–14 internal. */
  statusId: number;
  statusText: string;
  stdout: string;
  stderr: string;
  compileOutput: string;
  message: string;
  timeMs: number | null;
  memoryKb: number | null;
}

interface RawResult {
  token?: string;
  stdout?: string | null;
  stderr?: string | null;
  compile_output?: string | null;
  message?: string | null;
  time?: string | null;
  memory?: number | null;
  status?: { id: number; description: string };
}

const BATCH_SIZE = 20; // Judge0's default maximum batch size
const FIELDS = 'token,stdout,stderr,compile_output,message,status,time,memory';
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const unb64 = (s: string | null | undefined) => (s ? Buffer.from(s, 'base64').toString('utf8') : '');

export interface PollOptions {
  firstPollMs?: number;
  pollEveryMs?: number;
  timeoutMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run every submission and wait for all results (in the same order). */
export async function runOnJudge0(subs: Judge0Submission[], poll: PollOptions = {}): Promise<Judge0Result[]> {
  const config = judge0Config();
  if (!config) throw new RunnerError('NOT_CONFIGURED', 'The code runner is not set up on this server (JUDGE0_URL / key missing).');
  if (subs.length === 0) return [];
  const ids = await judge0LanguageIds(config);
  const results: Judge0Result[] = [];
  for (let i = 0; i < subs.length; i += BATCH_SIZE) {
    results.push(...(await runChunk(config, ids, subs.slice(i, i + BATCH_SIZE), poll)));
  }
  return results;
}

async function runChunk(config: Judge0Config, ids: Record<RunnableLanguage, number>, subs: Judge0Submission[], poll: PollOptions): Promise<Judge0Result[]> {
  const created = await call<({ token?: string } & Record<string, unknown>)[]>(config, '/submissions/batch?base64_encoded=true', {
    method: 'POST',
    body: {
      submissions: subs.map((s) => ({
        language_id: ids[s.language],
        source_code: b64(s.sourceCode),
        stdin: b64(s.stdin),
        cpu_time_limit: s.cpuTimeLimitSeconds,
        wall_time_limit: Math.min(20, s.cpuTimeLimitSeconds * 2 + 2),
        memory_limit: s.memoryLimitMb * 1024,
      })),
    },
  });
  if (!Array.isArray(created) || created.length !== subs.length || created.some((c) => !c.token)) {
    const problem = Array.isArray(created) ? JSON.stringify(created.find((c) => !c.token) ?? {}).slice(0, 200) : 'unexpected response';
    throw new RunnerError('UNAVAILABLE', `The code runner refused the submission: ${problem}`);
  }
  const tokens = created.map((c) => c.token!);

  const deadline = Date.now() + (poll.timeoutMs ?? pollDefaults.timeoutMs ?? 45_000);
  await sleep(poll.firstPollMs ?? pollDefaults.firstPollMs ?? 1200);
  for (;;) {
    const { submissions } = await call<{ submissions: RawResult[] }>(config, `/submissions/batch?tokens=${tokens.join(',')}&base64_encoded=true&fields=${FIELDS}`);
    const done = submissions.every((r) => (r?.status?.id ?? 1) > 2);
    if (done) {
      return submissions.map((r) => ({
        statusId: r.status!.id,
        statusText: r.status!.description,
        stdout: unb64(r.stdout),
        stderr: unb64(r.stderr),
        compileOutput: unb64(r.compile_output),
        message: unb64(r.message),
        timeMs: r.time != null ? Math.round(Number(r.time) * 1000) : null,
        memoryKb: r.memory ?? null,
      }));
    }
    if (Date.now() > deadline) throw new RunnerError('UNAVAILABLE', 'The code runner took too long to return results. Try again.');
    await sleep(poll.pollEveryMs ?? pollDefaults.pollEveryMs ?? 1500);
  }
}
