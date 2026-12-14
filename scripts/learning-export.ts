/**
 * `npm run learning:export -- --out <new folder> <recordings>...`: validates teacher-mode learning recordings and
 * exports them as fine-tuning examples for a chosen SiteOrigin Studio student (#4922, docs/learning-mode.md). With
 * `--verdicts`, the hindsight judge's (npm run learning:judge), only the runs it kept, as training data.
 */
import { EXPORT_FILES, formatVerdictSummary, parseExportArgs, runLearningExport } from './learning/export';
import { formatExportReport } from '@agent/learning-export';

const args = parseExportArgs(process.argv.slice(2));
if ('error' in args) {
  console.error(args.error);
  process.exit(2);
}
try {
  const { report, out, verdicts } = await runLearningExport(args);
  process.stdout.write(formatExportReport(report));
  if (verdicts) {
    process.stdout.write(formatVerdictSummary(verdicts));
    console.log(`\nWrote the judged training data to ${out}: only the runs the judge kept.`);
  } else
    console.log(
      `\nWrote ${report.totals.exported} examples to ${out}/${EXPORT_FILES.examples}, ${report.totals.routerExamples} router examples to ${EXPORT_FILES.router}, ${report.totals.trajectories} trajectories to ${EXPORT_FILES.trajectories}, and the report to ${EXPORT_FILES.report} and ${EXPORT_FILES.summary}. These are candidates: judge them with npm run learning:judge, then export again with --verdicts for training data.`
    );
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
