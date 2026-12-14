/**
 * A collection's comments loaded from the author's own copy of a comment service (#5768, shared/comments.ts): a
 * self-hosted Remark42 or Cusdis, whose code loads in the browser of every visitor who opens one of its entries. Like
 * the site's head code (engine/head-code-review.ts), the assistant never points comments at such an address without
 * the author's say: checked at commit with the form changes (engine/form-routing.ts, main/project/session.ts), and
 * asked about in the same review.
 *
 * Only an address a collection's comments come to load from is asked about: one added, one changed to another, and
 * one turned on again (or kept while the provider changes), and a collection with comments that comes to have entry
 * pages to show them on. Turning comments off, removing them, deleting the
 * collection or only changing whether visitors click to load them is not: what is gone loads nowhere, and what stays
 * already loads there.
 */
import type { ProjectState } from '@shared/types';
import { commentAdapter, commentOwnOrigins } from '@shared/comments';
import { hasDetailPages } from '@shared/collections';

/** The addresses a batch has collections load comments from that they did not before, and the change itself, as a grant names it. */
export interface CommentHostChange {
  /** Each collection that comes to load comments from an address of the author's own, with its provider and those addresses. */
  added: Array<{ collection: string; provider: string; hosts: string[] }>;
  /** The same collections coming to load from the same addresses with the same providers have the same key. */
  key: string;
}

/**
 * Each collection's provider and the addresses of the author's own it loads comments from, by collection ID: only a
 * collection with entry pages, where comments are shown, so giving it pages again brings them back and is asked about.
 */
function hostsOf(state: ProjectState): Map<string, { provider: string; hosts: string[] }> {
  const out = new Map<string, { provider: string; hosts: string[] }>();
  for (const [id, c] of Object.entries(state.collections ?? {})) {
    if (!c?.settings || !hasDetailPages(c.settings)) continue;
    const hosts = commentOwnOrigins(c.settings.comments);
    if (hosts.length) out.set(id, { provider: c.settings.comments!.provider, hosts });
  }
  return out;
}

/**
 * The addresses of the author's own that `after` has a collection load comments from and `before` did not (for that
 * collection, with that provider), or null when there are none.
 */
export function commentHostChange(before: ProjectState, after: ProjectState): CommentHostChange | null {
  const was = hostsOf(before);
  const found: Array<{ id: string; provider: string; hosts: string[] }> = [];
  for (const [id, now] of [...hostsOf(after)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const then = was.get(id);
    const hosts = now.hosts.filter((h) => then?.provider !== now.provider || !then.hosts.includes(h));
    if (hosts.length) found.push({ id, provider: now.provider, hosts });
  }
  if (!found.length) return null;
  return {
    added: found.map((f) => ({
      collection: after.collections[f.id].settings.name || f.id,
      provider: commentAdapter(f.provider)?.name ?? f.provider,
      hosts: f.hosts
    })),
    key: `comments\u0000${JSON.stringify(found)}`
  };
}

/**
 * What a review says of comments loading from the author's own addresses, in the app's words and never the model's:
 * every address whole, since a typed yes allows what the question says without the dialog that lists them.
 */
export function commentHostText(change: Pick<CommentHostChange, 'added'>): string {
  return change.added
    .map(
      (c) =>
        `Comments on ${c.collection} entries load ${c.provider} from ${c.hosts.join(' and ')}, whose code can run in the browser of any visitor who opens one.`
    )
    .join(' ');
}
