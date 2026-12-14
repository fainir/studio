/**
 * Keyword search over compiled Studio Help (#5785): the ranking Help uses on its own, and the one a semantic ranking is
 * combined with by section reference (hybrid.ts). It is pure and synchronous, needing only the compiled bundle: no Electron,
 * AI adapter, model or network, and nothing it shares with the exported website's visitor search.
 *
 * A section is found by the words of a query, each counted once, by the best place it appears in the section (see
 * `HELP_FIELD_WEIGHTS`) and by how few sections carry it. A query of several words finds only sections with at least
 * two thirds of them, a query that is a section's whole heading, title, alias or control label puts that section first,
 * and nothing else is added to fill the list. A plain English word of five letters or more that no section has finds
 * the words one letter away from it, at half weight.
 */
import type { EditorLocale } from '../i18n/locales';
import { readHelpSection } from './reader';
import { helpLabelKey, tokenizeHelpText, type HelpToken } from './tokenize';
import {
  HELP_EXCERPT_MAX,
  HELP_SEARCH_LIMIT,
  type HelpBundle,
  type HelpContent,
  type HelpKeywordIndex,
  type HelpSearchHit,
  type HelpSearchQuery
} from './types';

const BASE: EditorLocale = 'en';
/** What a query that is a section's whole label adds to its score. */
const LABEL_BONUS = 12;
/** What a word found only one letter away counts for, against the word itself. */
const FUZZY = 0.5;
/** What a joined word (`wp-content`) found as separate words counts for, against the word as written. */
const SPLIT = 0.75;
/** The shortest word a misspelling is looked for. */
const FUZZY_MIN = 5;

/** A word of the query, with each form it was written in. */
type Unit = HelpToken & { raws: string[] };

interface Prepared {
  terms: Map<string, number>;
  labels: Map<string, number>;
}
const prepared = new WeakMap<HelpKeywordIndex, Prepared>();

function prepare(index: HelpKeywordIndex): Prepared {
  let found = prepared.get(index);
  if (!found) {
    found = { terms: new Map(index.terms.map((t, i) => [t, i])), labels: new Map(index.labels.map((l, i) => [l, i])) };
    prepared.set(index, found);
  }
  return found;
}

/** A section a ranking found, with how well it matched, comparable only within that ranking. */
export interface HelpRankedSection {
  ref: string;
  score: number;
}

/** What keyword search makes of a query, each list of distinct sections best first. */
export interface HelpKeywordRanking {
  /** The sections with enough of the query: keyword search's results. */
  found: HelpRankedSection[];
  /**
   * The sections the query names: one of whose whole labels it is, or that have a file type (`.wpress`) in it as
   * written, however little they have of the rest of a long question.
   */
  exact: HelpRankedSection[];
}

/** Up to `limit` (at most ten) distinct sections for `query`, best first; none for a query with no words to match. */
export function searchHelp(bundle: HelpBundle, query: HelpSearchQuery): HelpSearchHit[] {
  return helpSearchHits(bundle.content, rankHelpKeywords(bundle, query).found, query);
}

/** Ranks every section by the words of `query`, in either of its locales. */
export function rankHelpKeywords(bundle: HelpBundle, query: Pick<HelpSearchQuery, 'text' | 'locale'>): HelpKeywordRanking {
  const { catalogue, index } = bundle;
  // A word written twice, or in two forms with one stem (`publish published`), is one unit that remembers each form.
  const byTerm = new Map<string, Unit>();
  for (const token of tokenizeHelpText(query.text)) {
    const key = `${token.kind}:${token.term}`;
    const unit = byTerm.get(key);
    if (!unit) byTerm.set(key, { ...token, raws: [token.raw] });
    else if (!unit.raws.includes(token.raw)) unit.raws.push(token.raw);
  }
  const units = [...byTerm.values()];
  const key = helpLabelKey(query.text);
  if (!units.length && !key) return { found: [], exact: [] };

  const { terms, labels } = prepare(index);
  const order = new Map(catalogue.sections.map((s, i) => [s.ref, i]));
  const eligible = (doc: number) => {
    const d = index.docs[doc];
    return d !== undefined && (d.locale === query.locale || d.locale === BASE) && order.has(d.ref);
  };
  const total = index.docs.length;

  /** Each document a term is in, with its weight times how rare the term is. */
  const scored = (term: string): Map<number, number> => {
    const out = new Map<number, number>();
    const at = terms.get(term);
    if (at === undefined) return out;
    const list = index.postings[at];
    const idf = Math.log(1 + total / Math.max(1, list.length / 2));
    for (let i = 0; i + 1 < list.length; i += 2) if (eligible(list[i])) out.set(list[i], list[i + 1] * idf);
    return out;
  };
  /** Documents that have every term, each scored by its weakest. */
  const all = (parts: string[]): Map<number, number> => {
    if (!parts.length) return new Map();
    const [first, ...rest] = parts.map(scored);
    const out = new Map<number, number>();
    for (const [doc, score] of first) {
      let low = score;
      for (const other of rest) low = Math.min(low, other.get(doc) ?? 0);
      if (low > 0) out.set(doc, low);
    }
    return out;
  };

  const unitScores = (unit: Unit): Map<number, number> => {
    if (unit.kind === 'cjk') return all(unit.parts);
    const exact = scored(unit.term);
    if (unit.kind === 'extension') return exact;
    if (unit.kind === 'joined') {
      // Found as separate words only when it has two that mean something: `wp-content` is `wp` and `content`, but
      // `in-app` is only ever itself, never every mention of `app`.
      if (unit.parts.length >= 2) for (const [doc, score] of all(unit.parts)) if (!exact.has(doc)) exact.set(doc, score * SPLIT);
      return exact;
    }
    if (terms.has(unit.term)) return exact;
    // Each form long enough to guess at: the words as written, and their stem.
    const tries = [...unit.raws, unit.term].filter((w) => w.length >= FUZZY_MIN && /^[a-z]+$/.test(w));
    if (!tries.length) return exact;
    const near = (word: string) => /^[a-z]+$/.test(word) && tries.some((t) => withinOneEdit(t, word));
    const found = new Set<string>();
    for (const term of index.terms) if (near(term)) found.add(term);
    index.forms.forEach((form, i) => {
      if (near(form)) found.add(index.terms[index.formTerms[i]]);
    });
    for (const term of found) for (const [doc, score] of scored(term)) exact.set(doc, Math.max(exact.get(doc) ?? 0, score * FUZZY));
    return exact;
  };

  const score = new Map<number, number>();
  const matched = new Map<number, number>();
  const named = new Set<number>();
  for (const unit of units) {
    if (unit.kind === 'extension') for (const doc of scored(unit.term).keys()) named.add(doc);
    for (const [doc, s] of unitScores(unit)) {
      score.set(doc, (score.get(doc) ?? 0) + s);
      matched.set(doc, (matched.get(doc) ?? 0) + 1);
    }
  }
  const whole = new Set<number>();
  const label = labels.get(key);
  if (label !== undefined) for (const doc of index.labelDocs[label]) if (eligible(doc)) whole.add(doc);

  // A word of one or two letters on its own matches too much running text: only a label that is exactly it counts.
  const lone = units.length === 1 && units[0].kind === 'word' && units[0].raws.every((r) => r.length <= 2);
  const needed = Math.ceil((2 * units.length) / 3);
  const found = new Map<string, number>();
  const exact = new Map<string, number>();
  for (const doc of new Set([...score.keys(), ...whole])) {
    const value = Math.round(((score.get(doc) ?? 0) + (whole.has(doc) ? LABEL_BONUS : 0)) * 1e6) / 1e6;
    const ref = index.docs[doc].ref;
    const keep = (into: Map<string, number>) => into.set(ref, Math.max(into.get(ref) ?? 0, value));
    if (whole.has(doc) || (!lone && (matched.get(doc) ?? 0) >= needed)) keep(found);
    if (whole.has(doc) || named.has(doc)) keep(exact);
  }
  const ranked = (sections: Map<string, number>): HelpRankedSection[] =>
    [...sections].map(([ref, score]) => ({ ref, score })).sort((a, b) => b.score - a.score || order.get(a.ref)! - order.get(b.ref)!);
  return { found: ranked(found), exact: ranked(exact) };
}

/** The first of `ranked` as results, up to the query's limit (at most ten), each in the words `content` has for its locale. */
export function helpSearchHits(content: HelpContent, ranked: readonly HelpRankedSection[], query: HelpSearchQuery): HelpSearchHit[] {
  const asked = query.limit === undefined || Number.isNaN(query.limit) ? HELP_SEARCH_LIMIT : Math.floor(query.limit);
  const limit = Math.max(1, Math.min(HELP_SEARCH_LIMIT, asked));
  const hits: HelpSearchHit[] = [];
  for (const { ref, score } of ranked) {
    if (hits.length === limit) break;
    const read = readHelpSection(content, ref, query.locale);
    if (read.status !== 'ok') continue;
    const { markdown: _markdown, text, destinations: _destinations, ...summary } = read.section;
    hits.push({ ...summary, rank: hits.length + 1, score, excerpt: excerpt(text) });
  }
  return hits;
}

/** The start of a section's text on one line, cut at a word where there is one, at most `HELP_EXCERPT_MAX` long. */
export function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  if (chars.length <= HELP_EXCERPT_MAX) return flat;
  const cut = chars.slice(0, HELP_EXCERPT_MAX - 1).join('');
  const space = cut.lastIndexOf(' ');
  return (space > HELP_EXCERPT_MAX / 2 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

/** Whether `a` becomes `b` by one letter added, removed or changed, or two neighbours swapped. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
