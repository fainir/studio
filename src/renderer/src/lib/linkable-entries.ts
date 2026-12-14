import type { ProjectState } from '@shared/types';
import { instantMs, scheduledMoment } from '@shared/dates';
import { entryPickerLabel, entryTitleCounts, hasDetailPages, isScheduledEntry, orderedEntries } from '@shared/collections';

/** An entry a link can go to, named as the pickers list it. */
export interface LinkableEntry {
  id: string;
  title: string;
  collectionId: string;
  collection: string;
  /** The entry's own, so its standing is read when it is listed. */
  draft: boolean;
  publishAt?: string;
}

/**
 * A listed entry's option: one the website leaves out says so first, a draft apart from a scheduled entry (#6021), so a
 * narrow picker that clips the title never hides it. `now` moves a scheduled entry on to the website at its time.
 */
export function linkableLabel(e: LinkableEntry, now?: number): string {
  if (isScheduledEntry(e, now)) return `Scheduled: ${e.title}`;
  return e.draft !== false ? `Draft: ${e.title}` : e.title;
}

/** What a chosen scheduled entry's field says (#6021): when the website takes it, and what a link to it does till then. */
export function linkableDue(e: LinkableEntry, language: string | undefined, now?: number): string | undefined {
  return isScheduledEntry(e, now) && instantMs(e.publishAt) !== undefined
    ? `The website leaves it out until ${scheduledMoment(e.publishAt, language)}. While anything published links to it, the website export stops: wait until then, or change the link.`
    : undefined;
}

/**
 * What a link can go to: every entry with a page of its own (drafts too), newest first within each collection, the
 * collections by ID. `self` (the entry being written) is left out when given.
 */
export function linkableEntries(state: ProjectState, self?: string): LinkableEntry[] {
  const all = listed(state.collections ?? {});
  return self === undefined ? all : all.filter((p) => p.id !== self);
}

/** Every link field on screen lists the same entries: worked out once per version of the collections. */
const cache = new WeakMap<object, LinkableEntry[]>();
function listed(collections: ProjectState['collections']): LinkableEntry[] {
  const hit = cache.get(collections);
  if (hit) return hit;
  const out = Object.keys(collections)
    .filter((id) => hasDetailPages(collections[id].settings))
    .sort()
    .flatMap((id) => {
      const collection = collections[id];
      const titles = entryTitleCounts(collection);
      return orderedEntries(collection).map((e) => ({
        id: e.id,
        title: entryPickerLabel(collection, e, titles),
        collectionId: id,
        collection: collection.settings.name,
        draft: e.draft,
        ...(e.publishAt !== undefined ? { publishAt: e.publishAt } : {})
      }));
    });
  cache.set(collections, out);
  return out;
}
