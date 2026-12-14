import type { ProjectState } from '@shared/types';
import type { RichPages } from '@shared/richtext';
import { ENTRY_LINK_PREFIX, entryTarget, linkFromTarget } from '@shared/richtext';
import { collectionIndexRoutes, linkRoutes } from '@shared/archives';
import { isScheduledEntry, siteEntries } from '@shared/collections';
import { linkableDue } from './linkable-entries';

/** An entry a rich text field's link can go to, offered by its address (#6297). */
export interface RichLinkEntry {
  id: string;
  route: string;
  title: string;
  collectionId: string;
  collection: string;
  draft: boolean;
  publishAt?: string;
}

/** A field redrawn as a destination is typed lists the same entries: worked out once per version of the project. */
const cache = new WeakMap<ProjectState, RichLinkEntry[]>();

/** Every entry with a page of its own, drafts included, by the address a typed destination is read back by. */
export function richLinkEntries(state: ProjectState): RichLinkEntry[] {
  const hit = cache.get(state);
  if (hit) return hit;
  const out = siteEntries(state).map(({ collection, entry, route }) => ({
      id: entry.id,
      route,
      title: entry.title,
      collectionId: collection.settings.id,
      collection: collection.settings.name,
      draft: entry.draft,
    ...(entry.publishAt !== undefined ? { publishAt: entry.publishAt } : {})
  }));
  cache.set(state, out);
  return out;
}

/**
 * How a link's stored destination is shown in a rich text field's Link destination (#6297): a link to an entry by the
 * entry's address (its query kept), which Apply reads back to the same entry, rather than its `entry:` ID. Anything else,
 * and an entry with no address that reads back to it (gone, or its address taken), as it is stored.
 */
export function shownLinkTarget(target: string, state: ProjectState | undefined, pages: RichPages): string {
  if (!state || !target.startsWith(ENTRY_LINK_PREFIX)) return target;
  const to = entryTarget(target.slice(ENTRY_LINK_PREFIX.length));
  const found = richLinkEntries(state).find((e) => e.id === to.target);
  if (!found) return target;
  const shown = `${found.route}${to.query ?? ''}`;
  const back = linkFromTarget(shown, pages, false, undefined, collectionIndexRoutes(state), linkRoutes(state));
  return back?.type === 'entry' && back.target === to.target && (back.query ?? '') === (to.query ?? '') ? shown : target;
}

/**
 * What a rich text field says under a destination that goes to an entry: its name and collection, and when the website
 * leaves it out (a draft, or scheduled for later), what a link to it does meanwhile. Undefined for an entry the project
 * has no page for.
 */
export function entryLinkHint(entryId: string, state: ProjectState | undefined, now?: number): string | undefined {
  if (!state) return undefined;
  const e = richLinkEntries(state).find((x) => x.id === entryId);
  if (!e) return undefined;
  const goes = `Goes to “${e.title}” at ${e.route}, in ${e.collection}.`;
  const due = linkableDue(e, state.site.language, now);
  if (due) return `${goes} ${due}`;
  return e.draft !== false && !isScheduledEntry(e, now)
    ? `${goes} It is a draft the website leaves out: the website export stops until it is published or the link is changed.`
    : goes;
}
