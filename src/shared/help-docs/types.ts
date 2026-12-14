/**
 * What Studio Help compiles its articles into, and what reading and searching them return (#5785). The three compiled
 * parts are plain data, written out and read back as JSON, each in an order fixed by article ID and section order, so
 * the same articles always compile to the same bytes:
 *
 * - the catalogue: every section's reference, in reading order, and nothing else;
 * - the content: each locale's articles and the sections it has its own words for, which is all a reader needs;
 * - the keyword index: the terms each section is found by, which only search loads.
 */
import type { EditorLocale } from '../i18n/locales';
import type { HelpDestination } from './destinations';

/** Every section a reader can open, in the order Help lists them: articles by ID, sections as written. */
export interface HelpCatalogue {
  sections: HelpCatalogueEntry[];
}

export interface HelpCatalogueEntry {
  /** `importing.wordpress#existing-project`, or `importing.wordpress` for an article's opening. */
  ref: string;
  article: string;
  /** The section's ID, its anchor in the article, or null for the opening. */
  anchor: string | null;
}

/**
 * Each locale's own words. English has every article and section; another locale has only what it translates. Like the
 * catalogue and the index, it is read-only once compiled: the reader keeps lookups of it.
 */
export interface HelpContent {
  locales: HelpLocaleContent[];
}

export interface HelpLocaleContent {
  locale: EditorLocale;
  articles: HelpArticleContent[];
}

export interface HelpArticleContent {
  id: string;
  title: string;
  summary: string;
  /** The sections this locale has words for, in the article's order. */
  sections: HelpSectionText[];
}

export interface HelpSectionText {
  ref: string;
  anchor: string | null;
  heading: string;
  /** Markdown for the reader, its heading and destination markers left out. */
  markdown: string;
  /** Plain text, one line per block. */
  text: string;
  destinations: HelpDestination[];
}

/**
 * The terms each section is found by. A document is one section in one locale's words, and every posting names its
 * document by position in `docs`, which only means something inside this index: a section is matched to the catalogue
 * and the content by its reference, never by position, so an index can't point at the wrong section.
 */
export interface HelpKeywordIndex {
  docs: Array<{ ref: string; locale: EditorLocale }>;
  /** Every term, in code-unit order. */
  terms: string[];
  /** For the term at the same position, `[doc, weight, doc, weight, …]` in document order. */
  postings: number[][];
  /**
   * English words as written whose term is their stem (`publishing` for `publish`), in code-unit order, so a
   * misspelling of the word as written (`publishign`) still finds the stem.
   */
  forms: string[];
  /** For the form at the same position, the position of its stem in `terms`. */
  formTerms: number[];
  /** Whole labels (headings, titles, aliases, UI terms) as `helpLabelKey` reads them, in code-unit order. */
  labels: string[];
  /** For the label at the same position, the documents that carry it, in document order. */
  labelDocs: number[][];
}

export interface HelpBundle {
  catalogue: HelpCatalogue;
  content: HelpContent;
  index: HelpKeywordIndex;
}

/** A section as a list of results or a reader shows it. */
export interface HelpSectionSummary {
  ref: string;
  article: string;
  anchor: string | null;
  /** The article's title in the locale asked for when the article is translated, otherwise in English. */
  articleTitle: string;
  heading: string;
  /** The locale this section's words are in: the one asked for when it is translated, otherwise English. */
  locale: EditorLocale;
}

export interface HelpSectionRead extends HelpSectionSummary {
  markdown: string;
  text: string;
  destinations: HelpDestination[];
}

/** Why a reference can't be read: it isn't one (`invalid`), or no section has it now (`unknown`). */
export type HelpUnavailableReason = 'invalid' | 'unknown';

export type HelpReadResult =
  { status: 'ok'; section: HelpSectionRead } | { status: 'unavailable'; ref: string; reason: HelpUnavailableReason };

export interface HelpSearchQuery {
  text: string;
  locale: EditorLocale;
  /** At most this many results, 1 to 10; 10 when left out. */
  limit?: number;
}

/** The longest text a search takes, in UTF-16 code units: a question, not a page. */
export const HELP_QUERY_MAX = 256;

/** A search as the editor asks for it (BuilderApi help.search). */
export interface HelpSearchRequest {
  /** The caller's own ID for it, new for each search, which `cancelSearch` names. */
  requestId: string;
  /** What to look for, at most `HELP_QUERY_MAX` long and not blank. */
  text: string;
  locale: EditorLocale;
  /** At most this many results, 1 to `HELP_SEARCH_LIMIT`; that many when left out. */
  limit?: number;
}

/** Help's sections, or `unavailable` when the installed Help can't be read. */
export type HelpListAnswer = { status: 'ok'; sections: HelpSectionSummary[] } | { status: 'unavailable' };

/** A section, `missing` when no section has that reference now, or `unavailable` when Help itself can't be read. */
export type HelpReadAnswer = { status: 'ok'; section: HelpSectionRead } | { status: 'missing'; ref: string } | { status: 'unavailable' };

/**
 * What a search found, an empty list when nothing matches. Otherwise why there is no answer: `cancelled` (by its ID, or
 * with the editor page or the app), `busy` (too many searches are waiting, or one is still under way by that ID), or
 * `unavailable` (Help couldn't be searched; asking again tries afresh).
 */
export type HelpSearchAnswer = { status: 'ok'; hits: HelpSearchHit[] } | { status: 'cancelled' | 'busy' | 'unavailable' };

export interface HelpSearchHit extends HelpSectionSummary {
  /** 1 for the best result. Ranks are what a later step combines with other rankings, by `ref`. */
  rank: number;
  /** How well it matched, comparable only within one search. */
  score: number;
  /** The start of its plain text, at most `HELP_EXCERPT_MAX` characters, ellipsis included. */
  excerpt: string;
}

/** The most results a search returns. */
export const HELP_SEARCH_LIMIT = 10;
/** The longest excerpt, in characters (code points), ellipsis included. */
export const HELP_EXCERPT_MAX = 200;
