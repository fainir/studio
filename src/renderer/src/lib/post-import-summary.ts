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
