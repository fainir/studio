import type { PostImportPreviewPost } from '@shared/api';

/**
 * What the post import review says after its count of published posts and drafts, about the drafts that are kept as such
 * for a reason their rows give: a sentence of its own, so it never reads as part of the count (#6005). Empty when there
 * are none. `held` is how many of the `drafts` those are; from WordPress, they are the ones published on the old site.
 */
export function heldDraftsSentence(drafts: number, held: number, wordpress: boolean): string {
  if (!held) return '';
  const count = held.toLocaleString();
  if (!wordpress) return `SiteOrigin Studio kept ${held === 1 ? 'one post as a draft' : `${count} posts as drafts`}.`;
  if (held === drafts) return `${held === 1 ? 'The draft was' : `All ${count} drafts were`} published on the old site.`;
  return `${held === 1 ? 'One of the drafts was' : `${count} of the drafts were`} published on the old site.`;
}

/** Whether a post's review line names terms: categories, tags, or those of a WordPress site's own taxonomies (#6153). */
export const namesTerms = (p: PostImportPreviewPost): boolean =>
  p.categories.length > 0 || p.tags.length > 0 || !!p.groupings?.some((g) => g.terms.length);

/** The switch that shows every post line's details, naming the other groupings when a line has terms of one. */
export const detailsSwitchLabel = (posts: readonly PostImportPreviewPost[]): string =>
  posts.some((p) => p.groupings?.some((g) => g.terms.length))
    ? 'Show old addresses, pictures, categories, tags and other groupings'
    : 'Show old addresses, pictures, categories and tags';
