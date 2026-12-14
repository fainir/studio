/**
 * `npm run learning:judge -- --out <verdicts.jsonl> <export folder>`: the hindsight judge (docs/learning-mode.md). An
 * open model reads each exported trajectory whole and says whether to keep it, teach it again or drop it; checks made
 * in code can veto keeping it. The judge is named by SITEORIGIN_JUDGE_BASE_URL and SITEORIGIN_JUDGE_MODEL (Kimi K3.1
 * Pro on Fireworks unless they name another listed in @shared/teacher-endpoints), its key by SITEORIGIN_JUDGE_API_KEY
 * or the host's own variable (FIREWORKS_API_KEY). Then `npm run learning:export -- --verdicts <verdicts.jsonl>`.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { localKeyProblem } from '@shared/local';
import { readTeacherEndpoint, teacherHostName } from '@shared/teacher-endpoints';
import { judgeRuns, parseJudgeArgs, readExistingVerdicts, readTrajectories, verdictWriter } from './learning/judge';

const args = parseJudgeArgs(process.argv.slice(2));
if ('error' in args) {
  console.error(args.error);
  process.exit(2);
}
const endpoint = readTeacherEndpoint(process.env, 'judge', localKeyProblem);
if ('refused' in endpoint) {
  console.error(`The judge can't be used: ${endpoint.refused}`);
  process.exit(2);
}
const stop = new AbortController();
process.once('SIGINT', () => {
  console.error('Stopping: the verdicts so far are kept, and the next run picks up the rest.');
  stop.abort();
});
// The verdicts go to a file of their own, never over what they judge.
const judged = existsSync(join(args.input, 'trajectories.jsonl')) ? join(args.input, 'trajectories.jsonl') : args.input;
if (resolve(args.out) === resolve(judged) || resolve(args.out) === resolve(args.input)) {
  console.error('--out must name a file other than the trajectories it judges.');
  process.exit(2);
}
try {
  const trajectories = await readTrajectories(args.input);
  const existing = await readExistingVerdicts(args.out);
  console.log(
    `Judging ${trajectories.length} runs with ${endpoint.model} on ${teacherHostName(endpoint.host)}, ${args.concurrency} at a time.`
  );
  const writer = await verdictWriter(args.out);
  try {
    const s = await judgeRuns(trajectories, existing, {
      endpoint,
      concurrency: args.concurrency,
      signal: stop.signal,
      write: writer.write,
      log: (m) => console.error(m)
    });
    console.log(
      `Judged ${s.judged} (${s.keep} kept, ${s.rerun} to teach again, ${s.drop} dropped); ${s.skipped} already judged; ${s.pending} left for the next run.`
    );
    if (s.pending) process.exitCode = 3;
  } finally {
    await writer.close();
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
