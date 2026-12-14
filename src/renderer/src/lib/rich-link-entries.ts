import type { ProjectState } from '@shared/types';
import type { RichIndexes, RichPages, RichRoutes } from '@shared/richtext';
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

/** A field redrawn as a destination is typed reads it against the same tables: worked out once per version of the project. */
const tables = new WeakMap<ProjectState, { indexes: RichIndexes; routes: RichRoutes }>();
const cache = new WeakMap<ProjectState, RichLinkEntry[]>();

/** The addresses a typed destination is read back by: collections' indexes, and entries, archives and files (linkFromTarget). */
export function richLinkTables(state: ProjectState): { indexes: RichIndexes; routes: RichRoutes } {
  const hit = tables.get(state);
  if (hit) return hit;
  const out = { indexes: collectionIndexRoutes(state), routes: linkRoutes(state) };
  tables.set(state, out);
  return out;
}

/**
 * Every entry with a page of its own, drafts included, by the address a typed destination is read back by: none at an
 * address that reads back to something else (a collection's index a hand edit put there).
 */
export function richLinkEntries(state: ProjectState): RichLinkEntry[] {
  const hit = cache.get(state);
  if (hit) return hit;
  const { indexes, routes } = richLinkTables(state);
  const taken = new Set(Object.values(indexes).map((r) => r.toLowerCase()));
  const at = (route: string, id: string) => {
    const key = route.toLowerCase();
    return !taken.has(key) && Object.hasOwn(routes, key) && routes[key].type === 'entry' && routes[key].target === id;
  };
  const out = siteEntries(state).flatMap(({ collection, entry, route }) =>
    at(route, entry.id)
      ? [
          {
            id: entry.id,
            route,
            title: entry.title,
            collectionId: collection.settings.id,
            collection: collection.settings.name,
            draft: entry.draft,
            ...(entry.publishAt !== undefined ? { publishAt: entry.publishAt } : {})
          }
        ]
      : []
  );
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
  const { indexes, routes } = richLinkTables(state);
  const back = linkFromTarget(shown, pages, false, undefined, indexes, routes);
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
    ? `${goes} It is a draft the website leaves out: while anything published links to it, the website export stops. Publish it, or change the link.`
    : goes;
}
