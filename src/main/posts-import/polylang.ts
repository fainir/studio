/**
 * What Polylang, WordPress's translation plugin, says of a site's posts and pages (#6173): the language each is in, from
 * the `language` term it is filed under, and the set of versions in other languages it is one of, from its
 * `post_translations` term. Read from the site model (wordpress-site.ts), so an export and a database say the same.
 */
import { isLanguageCode } from '@shared/languages';
import { phpUnserialize } from './siteorigin';
import { POLYLANG_LANGUAGES, POLYLANG_TRANSLATIONS, type WordPressItem, type WordPressTerm } from './wordpress-site';

/** The longest language code a page takes (`page.create`), and the longest translation set's slug kept. */
const LANGUAGE_CHARS = 20;
const SET_CHARS = 200;

/** What Polylang says of one item: its language as a code (`fr-FR`), and the set of its versions, when it says. */
export interface PolylangItem {
  language?: string;
  translationSet?: string;
}

/**
 * The code a Polylang language is written in on the website, as WordPress declares it in `<html lang>`: its locale with
 * a hyphen (`fr_FR` is `fr-FR`, `de_DE_formal` is `de-DE-formal`), read from its term's description, else its slug
 * (`fr`), the code Polylang knows it by. Each is the code as it is usually written: Polylang's Sindhi is `snd`, which is
 * `sd`, so the page is written right to left as Polylang has it. Undefined when neither is a code a page can take.
 */
export function polylangCode(term: Pick<WordPressTerm, 'slug' | 'description'>): string | undefined {
  const settings = term.description ? phpUnserialize(term.description) : undefined;
  const locale =
    settings && typeof settings === 'object' && !Array.isArray(settings) && typeof settings.locale === 'string'
      ? settings.locale.trim().replace(/_/g, '-')
      : '';
  for (const given of [locale, term.slug.trim()]) {
    const code = canonical(given);
    if (code.length <= LANGUAGE_CHARS && isLanguageCode(code)) return code;
  }
  return undefined;
}

/** A language code as it is usually written (`snd` is `sd`, `iw` is `he`), or as given where it is none. */
function canonical(code: string): string {
  if (!code) return code;
  try {
    return Intl.getCanonicalLocales(code)[0] ?? code;
  } catch {
    return code;
  }
}

/**
 * What Polylang says of each item of a site whose terms are `terms`: nothing for an item filed under no language. An
 * item filed under two languages, or two sets, is in none, as no page can say which is meant.
 */
export function polylangItems(terms: readonly WordPressTerm[]): (item: WordPressItem) => PolylangItem {
  const codes = new Map<string, string | undefined>();
  for (const t of terms) if (t.taxonomy === POLYLANG_LANGUAGES) codes.set(t.slug.toLowerCase(), polylangCode(t));
  return (item) => {
    const one = (taxonomy: string) => {
      const slugs = [...new Set(item.terms.filter((t) => t.taxonomy === taxonomy).map((t) => t.slug.trim().toLowerCase()))];
      return slugs.length === 1 && slugs[0] ? slugs[0] : undefined;
    };
    const slug = one(POLYLANG_LANGUAGES);
    if (!slug) return {};
    // A language the export filed it under without listing it is known by its slug alone.
    const language = codes.has(slug) ? codes.get(slug) : polylangCode({ slug });
    if (!language) return {};
    const set = one(POLYLANG_TRANSLATIONS);
    return { language, ...(set && set.length <= SET_CHARS ? { translationSet: set } : {}) };
  };
}
