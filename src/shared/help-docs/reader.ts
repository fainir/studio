/**
 * Reads one Studio Help section from the compiled content (#5785). It needs the content alone: no catalogue, keyword
 * index, tokenizer or Markdown parser is imported or loaded, so opening Help, reading a section or showing an old
 * citation never pays for search.
 */
import type { EditorLocale } from '../i18n/locales';
import { parseHelpRef } from './ref';
import type { HelpArticleContent, HelpContent, HelpLocaleContent, HelpReadResult, HelpSectionSummary, HelpSectionText } from './types';

/** The language every article is written in first, and the one a missing translation falls back to. */
const BASE: EditorLocale = 'en';

interface LocaleLookup {
  articles: Map<string, HelpArticleContent>;
  sections: Map<string, HelpSectionText>;
}

const lookups = new WeakMap<HelpLocaleContent, LocaleLookup>();

function lookup(content: HelpContent, locale: EditorLocale): LocaleLookup | undefined {
  const own = content.locales.find((l) => l.locale === locale);
  if (!own) return undefined;
  let found = lookups.get(own);
  if (!found) {
    found = {
      articles: new Map(own.articles.map((a) => [a.id, a])),
      sections: new Map(own.articles.flatMap((a) => a.sections.map((s) => [s.ref, s] as const)))
    };
    lookups.set(own, found);
  }
  return found;
}

/**
 * The section `ref` names, in `locale`'s words when it is translated and in English otherwise, under the article's
 * title in `locale` whenever the article is translated. A reference to a whole article (`importing.wordpress`) opens at
 * its opening text, or at its first section when it has none. A reference that isn't one, or that names an article or
 * section the content doesn't have (one deleted, renamed or never written), is unavailable, and says which.
 */
export function readHelpSection(content: HelpContent, ref: string, locale: EditorLocale): HelpReadResult {
  const parsed = parseHelpRef(ref);
  if (!parsed) return { status: 'unavailable', ref, reason: 'invalid' };
  const english = lookup(content, BASE);
  const article = english?.articles.get(parsed.article);
  if (!english || !article) return { status: 'unavailable', ref, reason: 'unknown' };
  const base = parsed.section === null ? (english.sections.get(ref) ?? article.sections[0]) : english.sections.get(ref);
  if (!base) return { status: 'unavailable', ref, reason: 'unknown' };

  const local = locale === BASE ? undefined : lookup(content, locale);
  const own = local?.sections.get(base.ref);
  const section = own ?? base;
  return {
    status: 'ok',
    section: {
      ref: base.ref,
      article: article.id,
      anchor: base.anchor,
      articleTitle: (local?.articles.get(article.id) ?? article).title,
      heading: section.heading,
      locale: own ? locale : BASE,
      markdown: section.markdown,
      text: section.text,
      // What a section links to in the editor is Studio's, not the translation's, so it is always the English one.
      destinations: base.destinations
    }
  };
}

/**
 * Every section Help lists, in reading order (articles by ID, sections as written), each titled as `readHelpSection`
 * titles it in `locale`: its own heading where the section is translated, and the article's title wherever the article
 * is. Like a read, it needs the content alone.
 */
export function listHelpSections(content: HelpContent, locale: EditorLocale): HelpSectionSummary[] {
  const english = content.locales.find((l) => l.locale === BASE);
  if (!english) return [];
  const local = locale === BASE ? undefined : lookup(content, locale);
  return english.articles.flatMap((article) => {
    const articleTitle = (local?.articles.get(article.id) ?? article).title;
    return article.sections.map((base) => {
      const own = local?.sections.get(base.ref);
      return {
        ref: base.ref,
        article: article.id,
        anchor: base.anchor,
        articleTitle,
        heading: (own ?? base).heading,
        locale: own ? locale : BASE
      };
    });
  });
}
