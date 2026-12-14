/**
 * What a text linking to a page already here says of that page becoming a draft or being published by an import that
 * updates it (#6213), and what keeping the page as it is changes of it: shared by the import's plan (selectPlan) and
 * its review, so both say the same.
 */

/**
 * The notes about one page already here, by its ID: `updates` says updating makes it a draft, `unless` that only
 * updating publishes it; kept as it is, the first goes and the second says it is a draft (`isDraft`).
 */
export type DraftLinkNotes = Record<string, { updates?: string; unless?: string; isDraft: string }>;

/**
 * Each note keeping the pages of `kept` changes, with what it becomes (null: it goes). A note a page not kept says too
 * (two pages of the same title) stays as it is, since it may be about that page.
 */
export function keptPageNotes(notes: DraftLinkNotes | undefined, kept: ReadonlySet<string>): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (!notes || !kept.size) return out;
  for (const [id, n] of Object.entries(notes)) {
    if (!kept.has(id)) continue;
    if (n.updates) out.set(n.updates, null);
    if (n.unless) out.set(n.unless, n.isDraft);
  }
  for (const [id, n] of Object.entries(notes)) {
    if (kept.has(id)) continue;
    if (n.updates) out.delete(n.updates);
    if (n.unless) out.delete(n.unless);
  }
  return out;
}

/**
 * Each note keeping the pages of `keptPages` and the posts of `keptPosts` changes (#6316): `pages` are the notes about
 * pages already here, by their IDs, and `posts` those about posts already here, by their entries.
 */
export function keptLinkNotes(
  pages: DraftLinkNotes | undefined,
  keptPages: ReadonlySet<string>,
  posts: DraftLinkNotes | undefined,
  keptPosts: ReadonlySet<string>
): Map<string, string | null> {
  return new Map([...keptPageNotes(pages, keptPages), ...keptPageNotes(posts, keptPosts)]);
}

/**
 * The notes of a text linking to a post or page already here that updating it makes a draft (`updates`): what only
 * updating brings, so a text the update leaves as it is says it too (#6316).
 */
export const updateLinkNotes = (...notes: Array<DraftLinkNotes | undefined>): Set<string> =>
  new Set(notes.flatMap((n) => Object.values(n ?? {}).flatMap((x) => (x.updates ? [x.updates] : []))));

/** `notes` as keeping those pages leaves them (keptPageNotes). */
export const settleNotes = (notes: string[], changed: ReadonlyMap<string, string | null>): string[] =>
  changed.size && notes.some((n) => changed.has(n))
    ? notes.flatMap((n) => {
        if (!changed.has(n)) return [n];
        const to = changed.get(n);
        return to === null || to === undefined ? [] : [to];
      })
    : notes;
