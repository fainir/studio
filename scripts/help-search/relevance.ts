/**
 * Measures how well a Help ranking finds the right section (#5786, docs/help-search-relevance.md): the questions in
 * tests/unit/fixtures/help-relevance/questions.yaml, asked of the English articles Studio ships together with the sample
 * articles beside them, which only exist to compete and are never published. A ranking is any function from a query to
 * section references, best first, so keyword search and a later combined one are scored on the same inputs.
 *
 * Scoring reads only the first ten references and matches each whole: the right article at the wrong heading is a miss.
 * `scripts/help-relevance.ts` is the command.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { load } from 'js-yaml';
import { z } from 'zod';
import { compileHelp } from '../../src/shared/help-docs/bundle';
import { readHelpCorpus, type HelpCorpus } from '../../src/shared/help-docs/corpus';
import { searchHelpByMeaning } from '../../src/shared/help-docs/hybrid';
import { searchHelp } from '../../src/shared/help-docs/search';
import { helpLabelKey } from '../../src/shared/help-docs/tokenize';
import { HELP_SEARCH_LIMIT, type HelpBundle } from '../../src/shared/help-docs/types';
import { compileHelpFiles, HELP_SOURCE_DIR, readHelpSources } from '../help-build';

/** The questions, the sample articles (`en/`) and the recorded baseline. */
export const RELEVANCE_DIR = resolve(import.meta.dirname, '../../tests/unit/fixtures/help-relevance');
export const BASELINE_FILE = join(RELEVANCE_DIR, 'keyword-baseline.json');

const refs = z.array(z.string()).min(1);
const questionSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    split: z.enum(['held-out', 'tuning', 'exact']),
    topic: z.enum(['wordpress', 'history', 'other', 'no answer']),
    ask: z.string(),
    anyOf: refs.optional(),
    allOf: z
      .array(z.union([z.string(), refs]))
      .min(2)
      .optional(),
    empty: z.string().optional(),
    unsupported: z.string().optional(),
    mustPass: z.number().int().min(1).max(HELP_SEARCH_LIMIT).optional()
  })
  .refine((q) => [q.anyOf, q.allOf, q.empty, q.unsupported].filter((v) => v !== undefined).length === 1, {
    message: 'needs exactly one of anyOf, allOf, empty and unsupported'
  })
  .refine((q) => q.mustPass === undefined || q.anyOf || q.allOf, { message: 'can only have mustPass with anyOf or allOf' });

export type Question = z.infer<typeof questionSchema>;

/** Section references for a query, best first. */
export type Ranking = (text: string) => string[] | Promise<string[]>;

/**
 * Each ranking that can be measured, made ready from the articles: `keyword` is the one Help falls back to, and
 * `hybrid` the one the app searches with, over semantic data encoded and checked as a build's is.
 */
export const RANKINGS: Record<string, (set: Pick<RelevanceSet, 'bundle' | 'corpus'>) => Ranking | Promise<Ranking>> = {
  keyword:
    ({ bundle }) =>
    (text) =>
      searchHelp(bundle, { text, locale: 'en' }).map((hit) => hit.ref),
  hybrid: ({ bundle, corpus }) => {
    const { scorer } = compileHelpFiles(corpus, bundle, 'relevance');
    const byMeaning = (text: string) => scorer.search(text, scorer.sections.length);
    return (text) => searchHelpByMeaning(bundle, byMeaning, { text, locale: 'en' }).map((hit) => hit.ref);
  }
};

export interface RelevanceSet {
  questions: Question[];
  corpus: HelpCorpus;
  bundle: HelpBundle;
  /** What was measured: a change to either means two runs can't be compared. */
  inputs: { articles: string; questions: string };
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Reads and checks questions. Throws naming every problem, a reference no section has included. */
export function parseQuestions(yaml: string, known: ReadonlySet<string>): Question[] {
  const raw = z.array(z.unknown()).min(1).parse(load(yaml));
  const problems: string[] = [];
  const seen = new Set<string>();
  const questions: Question[] = [];
  raw.forEach((entry, i) => {
    const id = (entry as { id?: unknown } | null)?.id;
    const name = typeof id === 'string' ? id : `question ${i + 1}`;
    const parsed = questionSchema.safeParse(entry);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.push(`${name}: ${[...issue.path, issue.message].join(' ')}`);
      return;
    }
    const q = parsed.data;
    if (seen.has(q.id)) problems.push(`${name}: the ID is already used`);
    seen.add(q.id);
    for (const need of needsOf(q)) {
      for (const ref of need) if (!known.has(ref)) problems.push(`${name}: no section is ${ref}`);
      if (new Set(need).size !== need.length) problems.push(`${name}: names a section twice for one part`);
    }
    questions.push(q);
  });
  if (problems.length) throw new Error(`The Help questions have problems:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  return questions;
}

/** The questions and the articles they are asked of. Only English is read, so a new translation changes no result. */
export function loadRelevanceSet(shippedDir = HELP_SOURCE_DIR, dir = RELEVANCE_DIR): RelevanceSet {
  const english = (root: string, as: string) =>
    readHelpSources(root)
      .filter((f) => f.path.startsWith('en/'))
      .map((f) => ({ path: f.path.replace('en/', as), source: f.source.replace(/\r\n/g, '\n') }));
  // The sample articles get a folder of their own, so one never shares a path with a shipped article or draft.
  const files = [...english(shippedDir, 'en/'), ...english(dir, 'en/relevance-samples/')];
  const corpus = readHelpCorpus(files);
  if (corpus.problems.length)
    throw new Error(
      `The Help articles have problems:\n${corpus.problems.map((p) => `  ${p.file} ${p.line}:${p.column} ${p.message}`).join('\n')}`
    );
  const bundle = compileHelp(corpus);
  const questions = parseQuestions(readFileSync(join(dir, 'questions.yaml'), 'utf8'), new Set(bundle.catalogue.sections.map((s) => s.ref)));
  // The articles themselves, not their compiled index, so a change to how they are indexed is measured as a ranking
  // change. File names and left-out files change nothing search sees.
  const sources = files
    .filter((f) => !corpus.skipped.includes(f.path))
    .map((f) => f.source)
    .sort();
  return { questions, corpus, bundle, inputs: { articles: sha256(sources), questions: sha256(questions) } };
}

export interface Result {
  question: Question;
  /** The first ten references the ranking gave. */
  order: string[];
  /** The place of the first correct section, from 1, or null when none is in the ten. Always null without an answer. */
  firstHit: number | null;
  /** Each part of the question with no section in the ten, as the sections that would have answered it. */
  missed: string[];
  /** Why this fails outright, whatever the totals are: a `mustPass` not met, or something found for no words. */
  failure: string | null;
}

/** What a question needs: for each of its parts, the sections that answer it. None for a question with no answer. */
export const needsOf = (q: Question): string[][] =>
  q.anyOf ? [q.anyOf] : (q.allOf ?? []).map((part) => (typeof part === 'string' ? [part] : part));
const either = (need: readonly string[]) => need.join(' or ');
const missedIn = (needs: string[][], order: readonly string[]) =>
  needs.filter((need) => !need.some((ref) => order.includes(ref))).map(either);

/** Scores one ranked list. A list with a repeated or unknown section is a broken ranking, not a poor one: it throws. */
export function scoreQuestion(question: Question, ranked: readonly string[], known: ReadonlySet<string>): Result {
  for (const [i, ref] of ranked.entries()) {
    if (!known.has(ref)) throw new Error(`"${question.ask}" returned ${ref}, which no section is`);
    if (ranked.indexOf(ref) !== i) throw new Error(`"${question.ask}" returned ${ref} twice`);
  }
  const order = ranked.slice(0, HELP_SEARCH_LIMIT);
  const needs = needsOf(question);
  const at = order.findIndex((ref) => needs.some((need) => need.includes(ref)));
  let failure: string | null = null;
  if (question.mustPass !== undefined) {
    const late = missedIn(needs, order.slice(0, question.mustPass));
    if (late.length) failure = `needs ${late.join(', and ')} in the first ${question.mustPass}`;
  }
  if (question.empty !== undefined && ranked.length) failure = 'has no words to search for, so nothing should be found';
  return { question, order, firstHit: at < 0 ? null : at + 1, missed: missedIn(needs, order), failure };
}

/** Asks `ranking` every question, in order. */
export async function measure(set: RelevanceSet, ranking: Ranking): Promise<Result[]> {
  const known = new Set(set.bundle.catalogue.sections.map((s) => s.ref));
  const results: Result[] = [];
  for (const question of set.questions) results.push(scoreQuestion(question, await ranking(question.ask), known));
  return results;
}

export interface Summary {
  /** Questions Help answers. */
  answerable: number;
  /** Of those, the ones with any correct section in the first ten. */
  found: number;
  /** Of those, the ones with everything they need in the first ten: less than `found` only by questions with parts. */
  complete: number;
  /** Of those, how many have their first correct section at each place, first place first. */
  firstHits: number[];
  /** Questions Help has no answer to, and how many of them still found something. */
  unsupported: number;
  unsupportedWithResults: number;
  /** Questions with no words, and how many of them still found something. */
  empty: number;
  emptyWithResults: number;
}

export function summarize(results: readonly Result[]): Summary {
  const answerable = results.filter((r) => needsOf(r.question).length);
  const unsupported = results.filter((r) => r.question.unsupported !== undefined);
  const empty = results.filter((r) => r.question.empty !== undefined);
  const withResults = (list: Result[]) => list.filter((r) => r.order.length).length;
  return {
    answerable: answerable.length,
    found: answerable.filter((r) => r.firstHit !== null).length,
    complete: answerable.filter((r) => !r.missed.length).length,
    firstHits: Array.from({ length: HELP_SEARCH_LIMIT }, (_, i) => answerable.filter((r) => r.firstHit === i + 1).length),
    unsupported: unsupported.length,
    unsupportedWithResults: withResults(unsupported),
    empty: empty.length,
    emptyWithResults: withResults(empty)
  };
}

const baselineSchema = z.strictObject({
  ranking: z.string(),
  inputs: z.strictObject({ articles: z.string(), questions: z.string() }),
  /** The held-out questions' totals, for reading: comparisons use `orders`. */
  heldOut: z.record(z.string(), z.union([z.number(), z.array(z.number())])),
  /** Each question's first ten references, by question ID. */
  orders: z.record(z.string(), z.array(z.string()))
});
/** A recorded run, as `keyword-baseline.json` holds it. */
export type Baseline = z.infer<typeof baselineSchema>;

const heldOut = (results: readonly Result[]) => results.filter((r) => r.question.split === 'held-out');

export function toBaseline(ranking: string, set: RelevanceSet, results: readonly Result[]): Baseline {
  return {
    ranking,
    inputs: set.inputs,
    heldOut: { ...summarize(heldOut(results)) },
    orders: Object.fromEntries(results.map((r) => [r.question.id, r.order]))
  };
}

export function readBaseline(file = BASELINE_FILE): Baseline {
  try {
    return baselineSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (err) {
    throw new Error(`${file} is not a recorded baseline`, { cause: err });
  }
}

/** What in a run's inputs is not what the baseline was recorded with; a comparison needs none. */
export const changedInputs = (baseline: Baseline, set: RelevanceSet): string[] =>
  (['articles', 'questions'] as const).filter((part) => baseline.inputs[part] !== set.inputs[part]);

const place = (rank: number | null) => (rank === null ? 'not found' : `place ${rank}`);

/**
 * Each question whose results differ from a run recorded with the same inputs, one line each, so a gain never hides a
 * loss: what its first correct section and its missed sections were and are, or that only the order around them moved.
 */
export function compareToBaseline(baseline: Baseline, set: RelevanceSet, results: readonly Result[]): string[] {
  const known = new Set(set.bundle.catalogue.sections.map((s) => s.ref));
  return results.flatMap((now) => {
    const { id } = now.question;
    const before = scoreQuestion(now.question, baseline.orders[id] ?? [], known);
    if (before.order.join() === now.order.join()) return [];
    const name = `[${now.question.split}] ${id}`;
    if (!needsOf(now.question).length) return [`${name}: ${before.order.length} result(s), now ${now.order.length}`];
    const moved = before.firstHit !== now.firstHit;
    const missed = before.missed.join() !== now.missed.join();
    if (!moved && !missed) return [`${name}: same first correct place, other sections moved`];
    // Fewer missing parts is better, then an earlier first place; one missing part traded for another is neither.
    const rank = (r: Result) => r.firstHit ?? Infinity;
    const change = now.missed.length - before.missed.length || (rank(now) === rank(before) ? 0 : rank(now) - rank(before));
    const verdict = change < 0 ? 'better' : change > 0 ? 'worse' : 'changed';
    const gap = (r: Result) => place(r.firstHit) + (r.question.allOf && r.missed.length ? `, missing ${r.missed.join(', and ')}` : '');
    return [`${name}: ${verdict}, ${gap(before)}, now ${gap(now)}`];
  });
}

const share = (part: number, whole: number) => `${part} of ${whole}${whole ? ` (${((100 * part) / whole).toFixed(1)}%)` : ''}`;

/**
 * Questions with an answer whose whole wording is a label or a run of words in an article, so any keyword search finds
 * them. Names typed exactly (`exact`) are meant to be. Reported, not failed: an article may well gain such an alias.
 */
export function copiedQuestions({ questions, bundle }: RelevanceSet): Question[] {
  const articles = bundle.content.locales.flatMap((l) => l.articles);
  const texts = articles.flatMap((a) => [a.title, a.summary, ...a.sections.flatMap((s) => [s.heading, s.text])]).map(helpLabelKey);
  return questions.filter((q) => {
    if (q.split === 'exact' || !needsOf(q).length) return false;
    const key = helpLabelKey(q.ask);
    return bundle.index.labels.includes(key) || texts.some((text) => ` ${text} `.includes(` ${key} `));
  });
}

/** The report: each split's totals, held-out first and by topic, then every question that did not get what it needs. */
export function describeResults(name: string, set: RelevanceSet, results: readonly Result[]): string {
  const lines = [`${name} ranking, ${results.length} questions over ${set.bundle.catalogue.sections.length} sections`];
  for (const split of ['held-out', 'exact', 'tuning'] as const) {
    const list = results.filter((r) => r.question.split === split);
    if (!list.length) continue;
    const s = summarize(list);
    const parts = summarize(list.filter((r) => r.question.allOf));
    lines.push('', `${split} questions`, `  correct section in the first ten: ${share(s.found, s.answerable)}`);
    if (split === 'held-out')
      for (const topic of ['wordpress', 'history', 'other'] as const) {
        const t = summarize(list.filter((r) => r.question.topic === topic));
        lines.push(`    ${topic}: ${share(t.found, t.answerable)}`);
      }
    if (parts.answerable)
      lines.push(
        `  everything needed in the first ten: ${share(s.complete, s.answerable)}`,
        `    questions with several parts: ${share(parts.complete, parts.answerable)}`
      );
    s.firstHits.forEach((n, i) => {
      if (n) lines.push(`  first correct section at place ${i + 1}: ${share(n, s.answerable)}`);
    });
    if (s.unsupported) lines.push(`  unsupported, something found: ${share(s.unsupportedWithResults, s.unsupported)}`);
    if (s.empty) lines.push(`  empty, something found: ${share(s.emptyWithResults, s.empty)}`);
  }

  const order = (r: Result) => (r.order.length ? r.order.map((ref, i) => `${i + 1}. ${ref}`).join('  ') : 'nothing');
  const list = (title: string, found: readonly Result[], detail: (r: Result) => string[]) => {
    if (!found.length) return;
    lines.push('', title);
    for (const r of found) {
      lines.push(`  [${r.question.split}] ${r.question.id}: "${r.question.ask}"`);
      for (const line of [...detail(r), `found    ${order(r)}`]) lines.push(`      ${line}`);
    }
  };
  list(
    'Failures',
    results.filter((r) => r.failure),
    (r) => [r.failure!]
  );
  list(
    'Misses',
    results.filter((r) => r.missed.length),
    (r) => [
      `expected ${needsOf(r.question).map(either).join(', and ')}`,
      ...(r.question.allOf ? [`missing  ${r.missed.join(', and ')}`] : [])
    ]
  );
  list(
    'Unsupported questions that found something',
    results.filter((r) => r.question.unsupported !== undefined && r.order.length),
    (r) => [`no answer: ${r.question.unsupported}`]
  );
  const copied = copiedQuestions(set).filter((q) => results.some((r) => r.question === q));
  if (copied.length)
    lines.push('', 'Worded as an article is, so too easy to find: reword', ...copied.map((q) => `  [${q.split}] ${q.id}: "${q.ask}"`));
  return lines.join('\n');
}
