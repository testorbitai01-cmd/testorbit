/**
 * A tiny stand-in for Judge0 (same HTTP API as RapidAPI's Judge0 CE): batch submissions with
 * base64 fields, polling (every program is "processing" on the first poll), /languages, and
 * request-limit errors. Programs are "run" by markers in the source code:
 *   ECHO → prints stdin · UPPER → prints stdin in capitals · SUM → prints the sum of the numbers
 *   SOURCE → prints the source it received (to check SQL setup / test input composition)
 *   SLOW → time limit · SYNTAX → compilation error · CRASH → runtime error
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ReceivedSubmission {
  language_id: number;
  source: string;
  stdin: string;
  cpu_time_limit: number;
  memory_limit: number;
  headers: http.IncomingHttpHeaders;
}

const dec = (s: string | null | undefined) => (s ? Buffer.from(s, 'base64').toString('utf8') : '');
const enc = (s: string) => Buffer.from(s, 'utf8').toString('base64');

function execute(source: string, stdin: string) {
  const ok = (stdout: string) => ({ status: { id: 3, description: 'Accepted' }, stdout, stderr: '', compile_output: '' });
  if (source.includes('SYNTAX')) return { status: { id: 6, description: 'Compilation Error' }, stdout: '', stderr: '', compile_output: "main.c:3: error: expected ';' before '}'" };
  if (source.includes('SLOW')) return { status: { id: 5, description: 'Time Limit Exceeded' }, stdout: '', stderr: '', compile_output: '' };
  if (source.includes('CRASH')) return { status: { id: 11, description: 'Runtime Error (NZEC)' }, stdout: '', stderr: 'Traceback: ZeroDivisionError', compile_output: '' };
  if (source.includes('SOURCE')) return ok(source);
  if (source.includes('UPPER')) return ok(stdin.toUpperCase());
  if (source.includes('SUM')) return ok(`${stdin.split(/\s+/).filter(Boolean).map(Number).reduce((a, b) => a + b, 0)}\n`);
  if (source.includes('ECHO')) return ok(stdin);
  return ok('');
}

export async function startFakeJudge0() {
  const received: ReceivedSubmission[] = [];
  const store = new Map<string, { result: ReturnType<typeof execute>; polled: boolean }>();
  let seq = 0;
  let failWith: number | null = null;
  let requests = 0;

  const server = http.createServer((req, res) => {
    requests += 1;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (failWith) return send(failWith, { message: 'You have exceeded the rate limit' });
    const url = new URL(req.url ?? '/', 'http://fake');
    if (req.method === 'GET' && url.pathname === '/languages') {
      return send(200, [
        { id: 71, name: 'Python (3.8.1)' },
        { id: 92, name: 'Python (3.11.2)' },
        { id: 62, name: 'Java (OpenJDK 13.0.1)' },
        { id: 91, name: 'Java (JDK 17.0.6)' },
        { id: 96, name: 'JavaFX (JDK 17.0.6, OpenJFX 22.0.2)' },
        { id: 82, name: 'SQL (SQLite 3.27.2)' },
        { id: 54, name: 'C++ (GCC 9.2.0)' },
        { id: 70, name: 'Python (2.7.17)' },
      ]);
    }
    if (req.method === 'POST' && url.pathname === '/submissions/batch') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw) as { submissions: { language_id: number; source_code: string; stdin: string; cpu_time_limit: number; memory_limit: number }[] };
        send(
          201,
          body.submissions.map((s) => {
            const source = dec(s.source_code);
            const stdin = dec(s.stdin);
            received.push({ language_id: s.language_id, source, stdin, cpu_time_limit: s.cpu_time_limit, memory_limit: s.memory_limit, headers: req.headers });
            const token = `tok-${++seq}`;
            store.set(token, { result: execute(source, stdin), polled: false });
            return { token };
          }),
        );
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/submissions/batch') {
      const tokens = (url.searchParams.get('tokens') ?? '').split(',');
      return send(200, {
        submissions: tokens.map((t) => {
          const entry = store.get(t)!;
          if (!entry.polled) {
            entry.polled = true;
            return { token: t, status: { id: 2, description: 'Processing' } };
          }
          const r = entry.result;
          return { token: t, status: r.status, stdout: enc(r.stdout), stderr: enc(r.stderr), compile_output: enc(r.compile_output), message: null, time: '0.012', memory: 3200 };
        }),
      });
    }
    send(404, { error: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    /** Every request answers with this HTTP status (e.g. 429) until reset with null. */
    failWith: (status: number | null) => (failWith = status),
    requestCount: () => requests,
    reset: () => {
      received.length = 0;
      failWith = null;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
