/** Three interleaved comparisons of two built trees. Keep the entire pair with the middle improvement for each fixture. */
import { changeMarkdown, changeTables, compareResults, machineDifference, protocolDifference, type RunResult } from './results';

export const ARMS = ['before-1', 'after-1', 'after-2', 'before-2', 'before-3', 'after-3'] as const;
export type Arm = (typeof ARMS)[number];

/** Never pair a stale build, a re-build partway through, or an arm from another machine or protocol. */
export function checkArm(name: Arm, run: RunResult, previous: Partial<Record<Arm, RunResult>>): void {
  const { build, config, cases } = run;
  if (run.schemaVersion !== 1 || !build.commit || !build.head?.startsWith(build.commit) || build.dirty !== false || !build.fingerprint)
    throw new Error(`${name} needs a clean checkout built from its current HEAD.`);
  if (
    !config.iterations ||
    !cases.length ||
    cases.length !== config.scenarios.length * config.fixtures.length ||
    cases.some((c) => c.status !== 'passed' || c.iterations.length !== config.iterations || !c.iterations.every((i) => i.ok))
  )
    throw new Error(`${name} has failed or missing iterations.`);
  const first = previous['before-1'];
  if (!first) return;
  const same = name.startsWith('before') ? first : previous['after-1'];
  if (same && (build.fingerprint !== same.build.fingerprint || build.head !== same.build.head))
    throw new Error(`The build changed during the run at ${name}.`);
  const why = protocolDifference(first, run) ?? machineDifference(first, run);
  if (why) throw new Error(`${name} differs from before-1: ${why}.`);
  if (
    config.iterations !== first.config.iterations ||
    config.scenarios.join() !== first.config.scenarios.join() ||
    config.fixtures.join() !== first.config.fixtures.join() ||
    ['arch', 'electron', 'node'].some((k) => first.machine[k] !== run.machine[k]) ||
    cases.length !== first.cases.length ||
    cases.some((c, i) => {
      const a = first.cases[i];
      return c.scenario !== a.scenario || c.fixture !== a.fixture || c.fixtureHash !== a.fixtureHash || c.templateHash !== a.templateHash;
    })
  )
    throw new Error(`${name} differs from before-1 in runtime, iterations, scenarios or fixtures.`);
}

export function pairedReport(runs: Record<Arm, RunResult>, target: string, markdown: boolean): string {
  const checked: Partial<Record<Arm, RunResult>> = {};
  for (const arm of ARMS) {
    checkArm(arm, runs[arm], checked);
    checked[arm] = runs[arm];
  }
  return runs['before-1'].config.fixtures
    .map((fixture) => {
      const pairs = ([1, 2, 3] as const).map((index) => {
        const before = runs[`before-${index}`];
        const after = runs[`after-${index}`];
        const changes = compareResults(before, after).filter((c) => c.fixture === fixture);
        if (changes.some((c) => c.status !== 'compared' || c.metrics.some((m) => m.verdict === 'incompatible')))
          throw new Error(`Cannot compare pair ${index} for ${fixture}.`);
        const matches = changes.flatMap((c) => c.metrics).filter((m) => m.metric === target);
        const metric = matches[0];
        if (matches.length !== 1 || metric.unit !== 'ms' || metric.changePct === null || !metric.before)
          throw new Error(`Expected one measurable duration "${target}" in pair ${index} for ${fixture}.`);
        return { index, before, after, changes, improvement: -metric.changePct, verdict: metric.verdict };
      });
      const middle = [...pairs].sort((a, b) => a.improvement - b.improvement)[1];
      const wins = pairs.every((p) => p.verdict === 'changed' && p.improvement > 0);
      const summary = pairs.map((p) => (p.verdict === 'changed' ? `${p.improvement.toFixed(1)}%` : '(noise)')).join(', ');
      const table = markdown ? changeMarkdown(middle.changes, middle.before, middle.after) : changeTables(middle.changes);
      return `The three pairs changed ${target} on ${fixture} by ${summary} (positive is faster). ${wins ? 'All three clear the noise band.' : 'No consistent improvement outside the noise band.'} Pair ${middle.index} has the median change.\n\n${table}`;
    })
    .join('\n\n');
}
