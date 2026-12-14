/**
 * `npm run help:relevance`: asks Help search the questions in tests/unit/fixtures/help-relevance and reports how often
 * the right section is in the first ten, every miss, and what changed from the recorded keyword baseline (#5786,
 * docs/help-search-relevance.md). It runs offline, on the Help source of this checkout.
 *
 *     npm run help:relevance                      report, and compare with the baseline
 *     npm run help:relevance -- --ranking keyword   measure that ranking (`RANKINGS` in help-search/relevance.ts)
 *     npm run help:relevance -- --tuning          show only the tuning questions, for adjusting a ranking
 *     npm run help:relevance -- --check           also fail unless the baseline is reproduced exactly
 *     npm run help:relevance -- --record          write the keyword ranking's results as the baseline
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  BASELINE_FILE,
  changedInputs,
  compareToBaseline,
  describeResults,
  loadRelevanceSet,
  measure,
  RANKINGS,
  readBaseline,
  toBaseline
} from './help-search/relevance';

export interface HelpRelevanceOptions {
  baselineFile?: string;
  rankings?: typeof RANKINGS;
  log?: (line: string) => void;
}

/** Runs the measurement with `argv` (the arguments after the script) and returns its exit code. */
export async function runHelpRelevance(argv: string[], options: HelpRelevanceOptions = {}): Promise<number> {
  const log = options.log ?? ((line: string) => console.log(line));
  const file = options.baselineFile ?? BASELINE_FILE;
  const rankings = options.rankings ?? RANKINGS;
  const { values } = parseArgs({
    args: argv,
    options: {
      ranking: { type: 'string', default: 'keyword' },
      tuning: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      record: { type: 'boolean', default: false }
    },
    strict: true
  });
  const name = values.ranking;
  if (!Object.hasOwn(rankings, name)) {
    log(`--ranking ${name} is not one of ${Object.keys(rankings).join(', ')}`);
    return 2;
  }
  if ((values.record || values.check) && (name !== 'keyword' || values.tuning || (values.record && values.check))) {
    log('--record and --check are for the whole keyword baseline: use one, without --tuning or another --ranking');
    return 2;
  }

  const all = loadRelevanceSet();
  // Only the tuning questions are asked, not just shown, so nothing a ranking logs or caches comes from the others.
  const set = values.tuning ? { ...all, questions: all.questions.filter((q) => q.split === 'tuning') } : all;
  const results = await measure(set, await rankings[name](set.bundle));
  log(describeResults(name, set, results));
  const failed = results.some((r) => r.failure);

  if (values.record) {
    if (failed) {
      log('\nNot recorded: a question that must pass fails.');
      return 1;
    }
    writeFileSync(file, `${JSON.stringify(toBaseline(name, set, results), null, 2)}\n`);
    log(`\nRecorded ${file}`);
    return 0;
  }

  let same = false;
  if (!existsSync(file)) log('\nThere is no baseline to compare with. Record one with --record.');
  else {
    const baseline = readBaseline(file);
    const changed = changedInputs(baseline, set);
    if (changed.length)
      log(`\nNot compared: the ${changed.join(' and ')} changed since the baseline was recorded. Record it again with --record.`);
    else {
      const differences = compareToBaseline(baseline, set, results);
      same = isDeepStrictEqual(toBaseline('keyword', set, results), baseline);
      if (differences.length) log(`\nChanged from the keyword baseline\n${differences.map((d) => `  ${d}`).join('\n')}`);
      else if (values.check && !same) log('\nThe baseline file is incomplete or was edited. Record it again with --record.');
      else log('\nSame results as the keyword baseline.');
    }
  }
  return failed || (values.check && !same) ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runHelpRelevance(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    }
  );
}
