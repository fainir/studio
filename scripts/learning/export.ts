/**
 * The files side of the teacher export (#4922, src/agent/learning-export.ts): reads learning recordings
 * (files, or folders of `.jsonl` files) and writes the examples and the report to a new folder of their own.
 *
 * The recordings are only ever read: the output folder must be empty or new, and may not be one of them, the folder
 * they are in, or inside it, so the app writing its next recording there never sees an export, and the next export never
 * reads one.
 */
import { createReadStream, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { chmod, mkdir, open, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from 'node:path';
import { applyVerdicts, exportTeacher, formatExportReport, type ExportReport, type VerdictSummary } from '@agent/learning-export';
import type { VerdictRecord } from '@agent/learning-judge';
import { isTeacherTarget, TEACHER_TARGETS, type TeacherTarget } from '@agent/teacher';

export const EXPORT_FILES = {
  examples: 'examples.jsonl',
  router: 'router-examples.jsonl',
  trajectories: 'trajectories.jsonl',
  /** With --verdicts: the runs the judge would have taught again, each with its hint for the teacher. */
  reruns: 'reruns.jsonl',
  report: 'summary.json',
  summary: 'summary.txt'
} as const;

export interface ExportArgs {
  target?: TeacherTarget;
  out: string;
  inputs: string[];
  /** The judge's verdicts (npm run learning:judge): only the runs it kept are exported. */
  verdicts?: string;
}

export const USAGE = `Usage: npm run learning:export -- [--target ${TEACHER_TARGETS.join('|')}] [--verdicts <verdicts.jsonl>] --out <new folder> <recording.jsonl or folder>...`;

/** The command line as `--out <folder>` (or `--out=<folder>`) and the recordings, or what is wrong with it. */
export function parseExportArgs(argv: readonly string[]): ExportArgs | { error: string } {
  let out: string | undefined;
  let target: TeacherTarget | undefined;
  let verdicts: string | undefined;
  const inputs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--target' || a.startsWith('--target=')) {
      const value = a === '--target' ? argv[++i] : a.slice('--target='.length);
      if (target || !isTeacherTarget(value)) return { error: `Choose one --target from ${TEACHER_TARGETS.join(', ')}. ${USAGE}` };
      target = value;
    } else if (a === '--verdicts' || a.startsWith('--verdicts=')) {
      const value = a === '--verdicts' ? argv[++i] : a.slice('--verdicts='.length);
      if (!value || value.startsWith('--')) return { error: `--verdicts needs the judge's verdicts file. ${USAGE}` };
      verdicts = value;
    } else if (a === '--out') {
      out = argv[++i];
      if (out?.startsWith('--')) return { error: `--out needs a folder, not ${out}. ${USAGE}` };
    } else if (a.startsWith('--out=')) out = a.slice('--out='.length);
    else if (a.startsWith('--')) return { error: `Unknown option ${a}. ${USAGE}` };
    else inputs.push(a);
  }
  if (!out) return { error: `Name a folder for the export with --out. ${USAGE}` };
  if (!inputs.length) return { error: `Name at least one recording or folder of recordings. ${USAGE}` };
  return { out, inputs, ...(target ? { target } : {}), ...(verdicts ? { verdicts } : {}) };
}

/**
 * A path with its symbolic links resolved, as far as it exists: a folder not made yet resolves through its parent.
 * `native` also gives the case the file system holds, so `/Data/Rec` and `/data/rec` on macOS are one folder.
 */
function real(path: string): string {
  const abs = resolve(path);
  if (existsSync(abs)) return realpathSync.native(abs);
  const parent = dirname(abs);
  return parent === abs ? abs : join(real(parent), basename(abs));
}

const within = (folder: string, path: string) => {
  const rel = relative(folder, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * A file's lines, read a piece at a time: a recording only ever grows, and may be more than one string, or one read,
 * can hold. The text after the last newline is a line of its own (one cut off part way).
 */
export async function readLines(file: string): Promise<string[]> {
  const lines: string[] = [];
  const reader = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of reader) lines.push(line);
  return lines;
}

/**
 * Exports the recordings to `out`. Throws (with a message for the person running it) when a recording cannot be read
 * or the output folder is not one the export may write to; records the exporter cannot use are reported, not thrown.
 */
export async function runLearningExport(
  args: ExportArgs
): Promise<{ report: ExportReport; files: string[]; out: string; verdicts?: VerdictSummary }> {
  const files: string[] = [];
  const folders: string[] = [];
  /** A recording, and the folders that hold it: the one it was named in, and the one its link leads to. */
  const add = (named: string) => {
    files.push(real(named));
    folders.push(real(dirname(named)));
  };
  for (const input of args.inputs) {
    const abs = resolve(input);
    if (!existsSync(abs)) throw new Error(`${input} does not exist.`);
    if (statSync(abs).isDirectory()) {
      folders.push(real(abs));
      // Only the folder's own files, never its folders: a link to a missing file is passed over.
      for (const name of readdirSync(abs).sort())
        if (name.endsWith('.jsonl') && existsSync(join(abs, name)) && statSync(join(abs, name)).isFile()) add(join(abs, name));
    } else if (statSync(abs).isFile()) add(abs);
    else throw new Error(`${input} is not a file or a folder.`);
  }
  const unique = [...new Set(files)];
  if (!unique.length) throw new Error('No .jsonl recordings were found in what was named.');

  const out = real(args.out);
  for (const folder of [...folders, ...unique.map(dirname)])
    if (within(folder, out))
      throw new Error(`The export can't go in ${out}: it is in the recordings' folder ${folder}. Name a folder of its own.`);
  for (const file of unique) if (within(out, file)) throw new Error(`The export can't go in ${out}: it holds the recording ${file}.`);
  if (existsSync(out) && (!statSync(out).isDirectory() || readdirSync(out).length))
    throw new Error(`${out} already exists and is not an empty folder. Name a new one, so no earlier export is overwritten.`);

  const inputs = [];
  for (const file of unique) inputs.push({ file, jsonl: await readLines(file) });
  const exported = exportTeacher(inputs, args.target);
  const { report } = exported;
  // Read before anything is written, so a verdicts file that can't be read leaves no export behind.
  const judged = args.verdicts ? applyVerdicts(exported, await readVerdicts(args.verdicts)) : null;
  const { examples, routerExamples, trajectories } = judged ?? exported;
  // Made here, not found: a folder (or a link) that appeared since the check above is refused. Private, as the
  // recordings are (src/main/learning.ts): the examples hold whole chats.
  if (!existsSync(out)) {
    await mkdir(dirname(out), { recursive: true });
    await mkdir(out, { mode: 0o700 });
  } else await chmod(out, 0o700);
  if (real(out) !== out) throw new Error(`${out} changed while the export was being made.`);
  // `wx`: never overwrite, should something else have written there meanwhile.
  const write = (name: string, text: string) => writeFile(join(out, name), text, { flag: 'wx', mode: 0o600 });
  // One record at a time: a large export is more than one string can hold.
  const lines = async (name: string, records: readonly unknown[]) => {
    const file = await open(join(out, name), 'wx', 0o600);
    try {
      // appendFile writes every byte, where one write may write only some.
      for (const r of records) await file.appendFile(JSON.stringify(r) + '\n');
    } finally {
      await file.close();
    }
  };
  await lines(EXPORT_FILES.examples, examples);
  await lines(EXPORT_FILES.router, routerExamples);
  await lines(EXPORT_FILES.trajectories, trajectories);
  if (judged) await lines(EXPORT_FILES.reruns, judged.reruns);
  await write(EXPORT_FILES.report, JSON.stringify(judged ? { ...report, verdicts: judged.summary } : report, null, 2) + '\n');
  await write(EXPORT_FILES.summary, formatExportReport(report) + (judged ? formatVerdictSummary(judged.summary) : ''));
  return { report, files: unique, out, ...(judged ? { verdicts: judged.summary } : {}) };
}

/** A verdicts file (learning:judge): one verdict a line, the last for a run winning. A line that can't be read stops the export. */
export async function readVerdicts(file: string): Promise<VerdictRecord[]> {
  if (!existsSync(file)) throw new Error(`${file} does not exist.`);
  const out: VerdictRecord[] = [];
  for (const [i, line] of (await readLines(file)).entries()) {
    if (!line.trim()) continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      throw new Error(`Line ${i + 1} of ${file} is not JSON: judge the export again, or remove the line.`);
    }
    const r = v as Partial<VerdictRecord>;
    // Which verdict counts, and whether its judge and answer do, is the export's to decide (applyVerdicts): a row only
    // has to say which run of which trajectory it is about, and who judged it, as learning:judge reads a row.
    if (
      !v ||
      typeof v !== 'object' ||
      typeof r.runId !== 'string' ||
      typeof r.conversationId !== 'string' ||
      typeof r.digest !== 'string' ||
      typeof r.v !== 'number' ||
      !r.judge ||
      typeof r.judge !== 'object' ||
      typeof r.judge.host !== 'string' ||
      typeof r.judge.model !== 'string' ||
      !r.model ||
      typeof r.model !== 'object'
    )
      throw new Error(`Line ${i + 1} of ${file} is not a verdict.`);
    out.push(v as VerdictRecord);
  }
  return out;
}

export function formatVerdictSummary(s: VerdictSummary): string {
  return [
    '',
    'Judged (--verdicts):',
    `  ${s.kept} of ${s.runs} runs kept, ${s.maskedSteps} wasted steps kept with no weight; ${s.rerun} to teach again (reruns.jsonl), ${s.dropped} dropped.`,
    `  Left out unjudged: ${s.unjudged} with no verdict, ${s.stale} judged on another export or rubric, ${s.withoutTrajectory} with no trajectory to judge.`,
    ''
  ].join('\n');
}
