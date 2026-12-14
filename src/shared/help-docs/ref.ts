/**
 * Studio Help references (#5772): `importing.wordpress#existing-project` names one section of an article, and
 * `importing.wordpress` names the article's opening. This module is only the shape of a reference, with no parser or
 * search code behind it, so the section reader can check one without loading either.
 */

const SEGMENT = '[a-z0-9]+(?:-[a-z0-9]+)*';
/** An article ID: lowercase words joined by hyphens, in dot-separated parts (`importing.wordpress`). */
export const HELP_ARTICLE_ID = new RegExp(`^${SEGMENT}(?:\\.${SEGMENT})*$`);
/** A section ID: lowercase words joined by hyphens (`existing-project`). */
export const HELP_SECTION_ID = new RegExp(`^${SEGMENT}$`);

/** `importing.wordpress#existing-project` (without `help:`) as its parts, or null when it isn't one. */
export function parseHelpRef(ref: string): { article: string; section: string | null } | null {
  const hash = ref.indexOf('#');
  const article = hash < 0 ? ref : ref.slice(0, hash);
  const section = hash < 0 ? null : ref.slice(hash + 1);
  if (!HELP_ARTICLE_ID.test(article)) return null;
  if (section !== null && !HELP_SECTION_ID.test(section)) return null;
  return { article, section };
}
