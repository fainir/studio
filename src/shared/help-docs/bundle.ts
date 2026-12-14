/**
 * Compiles a checked Studio Help corpus into its catalogue, content and keyword index (#5785; the shapes are in
 * `types.ts`). Everything is rebuilt from the corpus every time, in an order fixed by locale, article ID and section
 * order, so the same articles give the same output however their files are named or listed, and a deleted or renamed
 * section leaves nothing behind.
 */
import { EDITOR_LOCALES, type EditorLocale } from '../i18n/locales';
import { HELP_BASE_LOCALE, resolveHelpSections, type HelpCorpus } from './corpus';
import { helpLabelKey, indexTermsOf, tokenizeHelpText } from './tokenize';
import type { HelpBundle, HelpCatalogue, HelpContent, HelpKeywordIndex, HelpLocaleContent } from './types';

/**
 * How much a match in each part of a section counts. A section's heading names its task most closely; an article's
 * title and aliases name the whole article, so they go on the first section a locale has (its landing place) rather
 * than lifting every section of the article; bold control labels and code (`.wpress`) beat a passing mention.
 */
export const HELP_FIELD_WEIGHTS = { heading: 8, title: 6, alias: 6, term: 4, body: 1 } as const;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Compiles `corpus`, which must have no problems: one with problems throws, as `resolveHelpSections` does. */
export function compileHelp(corpus: HelpCorpus): HelpBundle {
  const english = resolveHelpSections(corpus, HELP_BASE_LOCALE);
  const catalogue: HelpCatalogue = { sections: english.map((s) => ({ ref: s.ref, article: s.article, anchor: s.id })) };
  const order = new Map(english.map((s, i) => [s.ref, i]));

  const content: HelpContent = { locales: [] };
  const docs: HelpKeywordIndex['docs'] = [];
  const postings = new Map<string, Map<number, number>>();
  const labels = new Map<string, Set<number>>();
  const forms = new Map<string, string>();

  const post = (doc: number, text: string, weight: number) => {
    for (const token of tokenizeHelpText(text)) {
      if (token.kind === 'word' && token.raw !== token.term) forms.set(token.raw, token.term);
      for (const term of indexTermsOf(token)) {
        const docsOf = postings.get(term) ?? new Map<number, number>();
        postings.set(term, docsOf);
        docsOf.set(doc, Math.max(docsOf.get(doc) ?? 0, weight));
      }
    }
  };
  const label = (doc: number, text: string) => {
    const key = helpLabelKey(text);
    if (!key) return;
    const docsOf = labels.get(key) ?? new Set<number>();
    labels.set(key, docsOf);
    docsOf.add(doc);
  };

  for (const { code } of EDITOR_LOCALES) {
    const articles = corpus.locales.get(code);
    if (!articles?.size) continue;
    const own: HelpLocaleContent = { locale: code, articles: [] };
    for (const article of articles.values()) {
      const sections = [...article.sections].sort((a, b) => order.get(a.ref)! - order.get(b.ref)!);
      own.articles.push({
        id: article.id,
        title: article.title,
        summary: article.summary,
        sections: sections.map((s) => ({
          ref: s.ref,
          anchor: s.id,
          heading: s.heading,
          markdown: s.markdown,
          text: s.text,
          destinations: s.destinations
        }))
      });
      sections.forEach((section, i) => {
        const doc = docs.push({ ref: section.ref, locale: code as EditorLocale }) - 1;
        if (i === 0) {
          post(doc, article.title, HELP_FIELD_WEIGHTS.title);
          label(doc, article.title);
          for (const alias of article.aliases) {
            post(doc, alias, HELP_FIELD_WEIGHTS.alias);
            label(doc, alias);
          }
        }
        // An opening's heading is the article's title, which only the landing section carries.
        if (section.id !== null) {
          post(doc, section.heading, HELP_FIELD_WEIGHTS.heading);
          label(doc, section.heading);
        }
        for (const term of section.terms) {
          post(doc, term, HELP_FIELD_WEIGHTS.term);
          label(doc, term);
        }
        post(doc, section.text, HELP_FIELD_WEIGHTS.body);
      });
    }
    content.locales.push(own);
  }

  const terms = [...postings.keys()].sort(compare);
  const labelKeys = [...labels.keys()].sort(compare);
  const formKeys = [...forms.keys()].sort(compare);
  const termAt = new Map(terms.map((t, i) => [t, i]));
  const index: HelpKeywordIndex = {
    docs,
    terms,
    postings: terms.map((t) => [...postings.get(t)!].sort(([a], [b]) => a - b).flatMap(([doc, weight]) => [doc, weight])),
    forms: formKeys,
    formTerms: formKeys.map((f) => termAt.get(forms.get(f)!)!),
    labels: labelKeys,
    labelDocs: labelKeys.map((k) => [...labels.get(k)!].sort((a, b) => a - b))
  };
  return { catalogue, content, index };
}
