/**
 * Help's ranking (#5808): keyword search (search.ts) and the sections whose meaning is nearest the query, scored by
 * Shimmer (help-search/shimmer), combined by section reference. What searches by meaning is handed in, so this module
 * loads no model and gives the keyword ranking unchanged without one.
 *
 * - **Exact names come first.** A section whose whole label the query is, or that has a file type the query names,
 *   keeps its keyword place above everything else.
 * - **Everything else** is ordered by reciprocal rank fusion: each ranking's first `WINDOW` sections count
 *   1 / (`RANK_CONSTANT` + place), so the two scores, which measure different things, are never compared. Two sections
 *   that come out equal keep their keyword order, and one only meaning found comes after one keyword search found.
 * - **Meaning needs evidence.** Every section that shares any word with a query scores something, so a section counts
 *   only when it has enough of what was asked (`MIN_COVERAGE`, `MIN_STRENGTH`). Nothing is added to fill the list, and
 *   a question Help has no words for finds nothing.
 * - **Meaning reads English**, the language of the model and of every section it encodes. A query with a letter of
 *   another script goes to keyword search alone, in any locale: the tokenizer drops what it doesn't know, which would
 *   judge `WordPress 导入图片` by its one English word. So does a query of one word, a name or a term to find as
 *   written. One in another language of the Latin script has too little evidence to find anything.
 */
import { rankHelpKeywords, helpSearchHits, searchHelp, type HelpRankedSection } from './search';
import { tokenizeHelpText } from './tokenize';
import { HELP_SEARCH_LIMIT, type HelpBundle, type HelpSearchHit, type HelpSearchQuery } from './types';

/** How far down each ranking a section still counts, whatever the query's limit, so a shorter list starts the same. */
const WINDOW = HELP_SEARCH_LIMIT;
/** The usual constant of reciprocal rank fusion: being in both rankings counts for more than leading one. */
const RANK_CONSTANT = 60;
/**
 * The least of the query a section found by meaning must have, as shares of the query's own weights (`ShimmerHit`): a
 * third of it at all, and a fifth by how much the section is about it. Chosen on the relevance set's tuning questions
 * alone (docs/help-search-relevance.md).
 */
const MIN_COVERAGE = 1 / 3;
const MIN_STRENGTH = 1 / 5;

/** A section found by meaning, with the evidence for it (`ShimmerHit`). */
export interface HelpMeaningMatch {
  ref: string;
  coverage: number;
  strength: number;
}

/** Every section that shares something with `text`, nearest first. */
export type HelpMeaningSearch = (text: string) => readonly HelpMeaningMatch[];

/** Whether `text` can be searched by meaning: two different words or more, all in the Latin script. */
export function helpQueryHasMeaning(text: string): boolean {
  if (/(?!\p{Script=Latin})\p{L}/u.test(text)) return false;
  return new Set(tokenizeHelpText(text).map((t) => t.term)).size > 1;
}

/**
 * Up to `limit` (at most ten) distinct sections for `query`, best first, by its words and by meaning. A section
 * `byMeaning` names that the catalogue doesn't have is left out.
 */
export function searchHelpByMeaning(bundle: HelpBundle, byMeaning: HelpMeaningSearch, query: HelpSearchQuery): HelpSearchHit[] {
  if (!helpQueryHasMeaning(query.text)) return searchHelp(bundle, query);
  const known = new Set(bundle.catalogue.sections.map((s) => s.ref));
  const near = byMeaning(query.text).filter((m) => m.coverage >= MIN_COVERAGE && m.strength >= MIN_STRENGTH && known.has(m.ref));
  if (!near.length) return searchHelp(bundle, query);

  const keyword = rankHelpKeywords(bundle, query);
  const exact = keyword.filter((m) => m.exact);
  const fused = new Map<string, number>();
  // Keyword first, so equal sections stay in its order: the sort below is stable.
  for (const ranking of [keyword, near])
    for (const [i, { ref }] of ranking.slice(0, WINDOW).entries()) fused.set(ref, (fused.get(ref) ?? 0) + 1 / (RANK_CONSTANT + i + 1));
  for (const { ref } of exact) fused.delete(ref);
  const ranked: HelpRankedSection[] = [
    // Above any fused score, which is at most 2 / (RANK_CONSTANT + 1).
    ...exact.map(({ ref }, i) => ({ ref, score: 1 + 1 / (RANK_CONSTANT + i + 1) })),
    ...[...fused].map(([ref, score]) => ({ ref, score })).sort((a, b) => b.score - a.score)
  ];
  return helpSearchHits(bundle.content, ranked, query);
}
