/**
 * The whole Studio Help corpus, checked as one (#5772): article IDs unique in each locale, every `help:` link pointing
 * at an article and section that exist, and every translation matching an English article. English is the corpus: a
 * locale only replaces what it translates, and anything it leaves out is read in English.
 */
import type { EditorLocale } from '../i18n/locales';
import { classifyHelpPath, parseHelpArticle, type HelpArticle, type HelpProblem, type HelpSection } from './article';

/** The language every article is written in first, and the one a missing translation falls back to. */
export const HELP_BASE_LOCALE: EditorLocale = 'en';

/** A file in the documentation folder: its path relative to that folder, `/`-separated, and its text. */
export interface HelpSourceFile {
  path: string;
  source: string;
}

export interface HelpCorpus {
  /** Each locale's articles by ID, in ID order. */
  locales: Map<EditorLocale, Map<string, HelpArticle>>;
  /** Every problem in every file, by file and position. Empty when the corpus can ship. */
  problems: HelpProblem[];
  /** Files left out on purpose (templates, drafts, contributor notes), by path. */
  skipped: string[];
}

/** A section as one locale reads it, with the article it belongs to and the locale its words came from. */
export interface ResolvedHelpSection extends HelpSection {
  article: string;
  articleTitle: string;
  /** The locale asked for when this section is translated, otherwise the base locale. `articleTitle` follows the
   *  article: translated whenever the article is, even where this section is read in English. */
  locale: EditorLocale;
}

/** Reads and checks every file. Only articles that read cleanly are kept; the rest are in `problems`. */
export function readHelpCorpus(files: readonly HelpSourceFile[]): HelpCorpus {
  const problems: HelpProblem[] = [];
  const skipped: string[] = [];
  const locales = new Map<EditorLocale, Map<string, HelpArticle>>();
  const ordered = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const file of ordered) {
    const place = classifyHelpPath(file.path);
    if (place.kind === 'skipped') {
      skipped.push(file.path);
      continue;
    }
    const parsed = parseHelpArticle(file.path, file.source);
    problems.push(...parsed.problems);
    if (parsed.draft) skipped.push(file.path);
    const article = parsed.article;
    if (!article) continue;
    const byId = locales.get(article.locale) ?? new Map<string, HelpArticle>();
    locales.set(article.locale, byId);
    const first = byId.get(article.id);
    if (first) {
      problems.push({
        file: article.file,
        line: article.idLine,
        column: 1,
        message: `uses the article ID "${article.id}", which ${first.file} already uses`
      });
      continue;
    }
    byId.set(article.id, article);
  }

  // Articles are listed by ID, so moving or renaming a file never reorders what a reader or search sees.
  for (const [locale, byId] of locales) locales.set(locale, new Map([...byId].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));

  const base = locales.get(HELP_BASE_LOCALE) ?? new Map<string, HelpArticle>();
  for (const [locale, byId] of locales) {
    if (locale === HELP_BASE_LOCALE) continue;
    for (const article of byId.values()) {
      const english = base.get(article.id);
      if (!english) {
        problems.push({
          file: article.file,
          line: article.idLine,
          column: 1,
          message: `translates "${article.id}", which has no English article`
        });
        continue;
      }
      const known = new Set(english.sections.map((s) => s.id));
      for (const section of article.sections) {
        if (known.has(section.id)) continue;
        problems.push({
          file: article.file,
          line: section.line,
          column: 1,
          message:
            section.id === null
              ? `has opening text that ${english.file} does not`
              : `has the section "${section.id}", which ${english.file} does not`
        });
      }
    }
  }

  // Every section a link can reach exists in English (a translation only replaces English sections), so links are
  // checked against English whatever locale they are written in, and one into an untranslated article still works.
  for (const byId of locales.values()) {
    for (const article of byId.values()) {
      for (const section of article.sections) {
        for (const ref of section.references) {
          const target = base.get(ref.article);
          const where = { file: article.file, line: ref.line, column: ref.column };
          const name = ref.section === null ? ref.article : `${ref.article}#${ref.section}`;
          if (!target) problems.push({ ...where, message: `links to help:${name}, but there is no article "${ref.article}"` });
          else if (ref.section !== null && !target.sections.some((s) => s.id === ref.section))
            problems.push({ ...where, message: `links to help:${name}, but "${ref.article}" has no section "${ref.section}"` });
        }
      }
    }
  }

  problems.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));
  return { locales, problems, skipped };
}

/**
 * Every section a reader of `locale` sees: one per English section, in English order, each in `locale` when it is
 * translated and in English otherwise. A section is never listed twice, and a translated article keeps its translated
 * title throughout. Only a corpus with no problems can be read: anything built from one with problems would carry its
 * broken links and missing articles, so this throws instead.
 */
export function resolveHelpSections(corpus: HelpCorpus, locale: EditorLocale): ResolvedHelpSection[] {
  if (corpus.problems.length) throw new Error(`The Help corpus has ${corpus.problems.length} problem(s); fix them before reading it`);
  const base = corpus.locales.get(HELP_BASE_LOCALE) ?? new Map<string, HelpArticle>();
  const local = locale === HELP_BASE_LOCALE ? undefined : corpus.locales.get(locale);
  const out: ResolvedHelpSection[] = [];
  for (const english of base.values()) {
    const translated = local?.get(english.id);
    for (const section of english.sections) {
      const own = translated?.sections.find((s) => s.id === section.id);
      out.push({
        ...(own ?? section),
        article: english.id,
        articleTitle: (translated ?? english).title,
        locale: own ? locale : HELP_BASE_LOCALE
      });
    }
  }
  return out;
}
