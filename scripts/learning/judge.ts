/**
 * The files and requests side of the hindsight judge (src/agent/learning-judge.ts): reads an export's trajectories,
 * asks an open model (@shared/teacher-endpoints, never OpenAI or Anthropic) for each run's verdict beside the checks
 * made in code, and appends one verdict a line to a verdicts file. A run already judged there, of the same trajectory,
 * rubric and judge, is not asked again, so a stopped run resumes where it left off; one whose requests kept failing is
 * left for the next.
 */
import { existsSync } from 'node:fs';
import { open, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TrajectoryExample } from '@agent/learning-export';
import {
  codedChecks,
  combineVerdict,
  judgeDigest,
  JUDGE_RUBRIC,
  JUDGE_RUBRIC_VERSION,
  parseVerdict,
  trajectoryDigest,
  type VerdictRecord
} from '@agent/learning-judge';
import { localModelProfile } from '@shared/local-models';
import { isApprovedEndpoint, type TeacherEndpoint } from '@shared/teacher-endpoints';
import { readLines } from './export';

export const JUDGE_USAGE =
  'Usage: npm run learning:judge -- [--concurrency <n>] --out <verdicts.jsonl> <export folder or trajectories.jsonl>';

export interface JudgeArgs {
  input: string;
  out: string;
  concurrency: number;
}

export function parseJudgeArgs(argv: readonly string[]): JudgeArgs | { error: string } {
  let out: string | undefined;
  let concurrency = 4;
  const inputs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (name: string) => (a === name ? argv[++i] : a.slice(name.length + 1));
    if (a === '--out' || a.startsWith('--out=')) out = value('--out');
    else if (a === '--concurrency' || a.startsWith('--concurrency=')) {
      concurrency = Number(value('--concurrency'));
      if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32)
        return { error: `--concurrency takes a whole number from 1 to 32. ${JUDGE_USAGE}` };
    } else if (a.startsWith('--')) return { error: `Unknown option ${a}. ${JUDGE_USAGE}` };
    else inputs.push(a);
  }
  if (!out || out.startsWith('--')) return { error: `Name the verdicts file with --out. ${JUDGE_USAGE}` };
  if (inputs.length !== 1) return { error: `Name one export folder or trajectories file. ${JUDGE_USAGE}` };
  return { input: inputs[0], out, concurrency };
}

/** The trajectories of an export folder (its trajectories.jsonl) or of a trajectories file. */
export async function readTrajectories(input: string): Promise<TrajectoryExample[]> {
  const file = existsSync(join(input, 'trajectories.jsonl')) ? join(input, 'trajectories.jsonl') : input;
  if (!existsSync(file)) throw new Error(`${input} is neither an export folder nor a trajectories file.`);
  return (await readLines(file))
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l) as TrajectoryExample;
      } catch {
        throw new Error(`Line ${i + 1} of ${file} is not JSON.`);
      }
    });
}

/**
 * The verdicts already in `file`, which is rewritten without a line a stopped run left cut off, and ended with a line
 * break, so what is appended next starts a line of its own. One judge writes to a file at a time.
 */
export async function readExistingVerdicts(file: string): Promise<VerdictRecord[]> {
  if (!existsSync(file)) return [];
  const kept: VerdictRecord[] = [];
  const text = await readFile(file, 'utf8');
  let torn = text.length > 0 && !text.endsWith('\n');
  const lines = text.split('\n');
  // The last line with anything on it: only it can be one a stopped run cut off.
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    let v: unknown;
    let parsed = true;
    try {
      v = JSON.parse(line);
    } catch {
      parsed = false;
    }
    if (parsed && isVerdictRow(v)) kept.push(v);
    // A last line cut off mid-write, after whole verdicts. Anything else is no verdicts file (a recording, an export
    // or another file named as --out by mistake), which is never rewritten.
    else if (i === last && !parsed && kept.length) torn = true;
    else throw new Error(`${file} is not a verdicts file (line ${i + 1}): name a new file, or the one learning:judge wrote.`);
  }
  if (torn) {
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, kept.map((v) => JSON.stringify(v) + '\n').join(''), { mode: 0o600 });
    await rename(temp, file);
  }
  return kept;
}

/**
 * A row that says which run of which trajectory it judged, and by which judge: the mark of a verdicts file. Whether its
 * answer reads as one is decided when a verdict is picked for a run, as the export decides it.
 */
function isVerdictRow(v: unknown): v is VerdictRecord {
  const r = v as Partial<VerdictRecord> | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.runId === 'string' &&
    typeof r.conversationId === 'string' &&
    typeof r.digest === 'string' &&
    typeof r.v === 'number' &&
    typeof r.judge?.host === 'string' &&
    typeof r.judge.model === 'string' &&
    !!r.model &&
    typeof r.model === 'object'
  );
}

/** A verdict's recorded answer read as the judge's reply is, or what is wrong with it. */
function readModelVerdict(m: unknown, steps = Number.MAX_SAFE_INTEGER) {
  const r = (m ?? {}) as Partial<VerdictRecord['model']>;
  return parseVerdict(JSON.stringify({ verdict: r.verdict, issues: r.issues, wasted_steps: r.wastedSteps, hint: r.hint }), steps);
}

export interface JudgeOptions {
  endpoint: TeacherEndpoint;
  concurrency: number;
  signal: AbortSignal;
  /** Appends one verdict. */
  write(record: VerdictRecord): Promise<void>;
  log(message: string): void;
  fetch?: typeof fetch;
  /** Waits between attempts; tests pass a quick one. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  attempts?: number;
}

export interface JudgeRunSummary {
  judged: number;
  skipped: number;
  pending: number;
  keep: number;
  rerun: number;
  drop: number;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

/** Whether `v` is a verdict of `t` as it is now, by this rubric and judge: then it is not asked again. */
const current = (v: VerdictRecord | undefined, t: TrajectoryExample, digest: string, endpoint: TeacherEndpoint) =>
  !!v && v.v === JUDGE_RUBRIC_VERSION && v.digest === digest && v.judge.host === endpoint.host && v.judge.model === endpoint.model;

/** Asks the judge about every trajectory not judged yet, `concurrency` at a time, and writes each verdict as it comes. */
export async function judgeRuns(
  trajectories: readonly TrajectoryExample[],
  existing: readonly VerdictRecord[],
  opts: JudgeOptions
): Promise<JudgeRunSummary> {
  const send = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? wait;
  const attempts = opts.attempts ?? 4;
  // Every verdict on each run of each conversation: one on this very trajectory, by this rubric and judge, is enough.
  const runKey = (m: { conversationId: string; runId: string }) => `${m.conversationId}\u0000${m.runId}`;
  const had = new Map<string, VerdictRecord[]>();
  for (const v of existing) had.set(runKey(v), [...(had.get(runKey(v)) ?? []), v]);
  const summary: JudgeRunSummary = { judged: 0, skipped: 0, pending: 0, keep: 0, rerun: 0, drop: 0 };
  const queue = trajectories.filter((t) => {
    // The verdict the export would take (the latest on this very trajectory, by this rubric) is this judge's.
    const digest = trajectoryDigest(t);
    const latest = (had.get(runKey(t.meta)) ?? []).findLast(
      (v) =>
        v.v === JUDGE_RUBRIC_VERSION &&
        v.digest === digest &&
        isApprovedEndpoint(v.judge, 'judge') &&
        !('error' in readModelVerdict(v.model, t.turns.length))
    );
    const skip = current(latest, t, digest, opts.endpoint);
    if (skip) summary.skipped++;
    return !skip;
  });
  const fields = localModelProfile(opts.endpoint.model).requestFields ?? {};
  /** Set when the judge refuses the key or does not know the model: no run is asked again. */
  let fatal = '';

  const ask = async (t: TrajectoryExample): Promise<VerdictRecord | string> => {
    const coded = codedChecks(t);
    const body = JSON.stringify({
      model: opts.endpoint.model,
      messages: [
        { role: 'system', content: JUDGE_RUBRIC },
        { role: 'user', content: judgeDigest(t, coded) }
      ],
      response_format: { type: 'json_object' },
      // A reasoning model spends much of it thinking: less, and the answer can come back empty.
      max_tokens: 16_000,
      temperature: 0.2,
      ...fields
    });
    let problem = '';
    for (let attempt = 0; attempt < attempts && !opts.signal.aborted && !fatal; attempt++) {
      if (attempt) await sleep(Math.min(60_000, 2_000 * 2 ** attempt), opts.signal);
      // Another run may have found the key refused while this one waited.
      if (opts.signal.aborted || fatal) break;
      let res: Response;
      try {
        res = await send(`${opts.endpoint.baseURL}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.endpoint.key}` },
          body,
          // A judge that never answers is given up on, as one that fails is.
          signal: AbortSignal.any([opts.signal, AbortSignal.timeout(10 * 60_000)]),
          redirect: 'error'
        });
      } catch (e) {
        problem = opts.signal.aborted ? 'stopped' : `the request failed (${e instanceof Error ? e.name : 'error'})`;
        continue;
      }
      if (!res.ok) {
        // The body is the host's, and is never logged: it may repeat the request.
        problem = `the judge answered ${res.status}`;
        const after = Number(res.headers.get('retry-after'));
        await res.body?.cancel().catch(() => undefined);
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          fatal = `${problem}: check the judge's key and model`;
          return fatal;
        }
        if (after > 0 && attempt < attempts - 1) await sleep(Math.min(120_000, after * 1000), opts.signal);
        continue;
      }
      let text = '';
      try {
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
        text = typeof json.choices?.[0]?.message?.content === 'string' ? json.choices[0].message.content : '';
      } catch {
        problem = 'the judge’s answer was not JSON';
        continue;
      }
      const model = parseVerdict(text, t.turns.length);
      if ('error' in model) {
        problem = text.trim() ? model.error : 'the judge’s answer was empty';
        continue;
      }
      return {
        v: JUDGE_RUBRIC_VERSION,
        runId: t.meta.runId,
        conversationId: t.meta.conversationId,
        digest: trajectoryDigest(t),
        judge: { host: opts.endpoint.host, model: opts.endpoint.model },
        model,
        coded,
        ...combineVerdict(t, model, coded)
      };
    }
    return fatal || problem || 'stopped';
  };

  let next = 0;
  const worker = async () => {
    while (next < queue.length && !opts.signal.aborted && !fatal) {
      const t = queue[next++];
      const got = await ask(t);
      if (typeof got === 'string') {
        summary.pending++;
        if (got !== 'stopped' && got !== fatal) opts.log(`${t.meta.runId}: left for the next run, ${got}.`);
        continue;
      }
      await opts.write(got);
      summary.judged++;
      summary[got.final]++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, queue.length) }, worker));
  if (fatal) opts.log(`Stopped: ${fatal}.`);
  summary.pending += queue.length - Math.min(next, queue.length);
  return summary;
}

/** Appends verdicts to `file` one at a time, each whole, private as the recordings are. */
export async function verdictWriter(file: string): Promise<{ write(record: VerdictRecord): Promise<void>; close(): Promise<void> }> {
  const handle = await open(file, 'a', 0o600);
  let chain = Promise.resolve();
  return {
    write: (record) => (chain = chain.then(() => handle.appendFile(JSON.stringify(record) + '\n'))),
    close: async () => {
      await chain;
      await handle.close();
    }
  };
}
