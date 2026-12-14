/**
 * Links a redesign left going to a page of the earlier site (shared/former-pages.ts, #5933), pointed at a page of this one
 * from Project health: what the choice changes, as the edits that change it.
 */
import type { EditOperation } from '@shared/ops';
import type { EntryDoc, ProjectState } from '@shared/types';
import type { Diagnostic } from '@shared/api';
import { isSyncedCollection } from '@shared/collections';
import { formerPageLinkUses, type PageLinkUse } from '@engine/page-links';
import { pageIds } from '@generator/checks';

type Place = { kind: 'entry' | 'collection'; id: string };

/** The entry or collection that holds a link, as a diagnostic names it: a collection's field defaults are its own. */
const placeOf = (u: PageLinkUse): Place | null =>
  u.owner.kind === 'entry'
    ? { kind: 'entry', id: u.owner.id }
    : u.owner.kind === 'template'
      ? { kind: 'collection', id: u.owner.id }
      : null;

/** Whether the link can be changed here: an entry synced from an external source is changed there. */
const editable = (state: ProjectState, u: PageLinkUse) =>
  u.owner.kind !== 'entry' || !isSyncedCollection(state.collections[u.owner.collectionId]?.settings);

/** Whether links to the earlier page `formerId` can be changed here: where the finding is, and anywhere else. */
export function formerLinkPlaces(state: ProjectState, formerId: string, owner: Diagnostic['owner']): { here: boolean; elsewhere: boolean } {
  const out = { here: false, elsewhere: false };
  for (const u of formerPageLinkUses(state, new Set([formerId]))) {
    const place = placeOf(u);
    if (!place || !editable(state, u)) continue;
    if (place.kind === owner?.kind && place.id === owner.id) out.here = true;
    else out.elsewhere = true;
  }
  return out;
}

/**
 * The edits that point links to the earlier page `formerId` at `pageId`: those `owner` holds, or every one without it. A
 * section is kept only when the page has it. `state` is left as it is.
 */
export function repointFormerLinks(state: ProjectState, formerId: string, pageId: string, owner?: Diagnostic['owner']): EditOperation[] {
  const next: ProjectState = { ...state, collections: structuredClone(state.collections) };
  const sections = pageIds(state, pageId);
  const entries = new Map<string, { collectionId: string; entryId: string }>();
  const defaults = new Set<string>();
  for (const u of formerPageLinkUses(next, new Set([formerId]))) {
    const place = placeOf(u);
    if (!place || !editable(state, u) || (owner && (place.kind !== owner.kind || place.id !== owner.id))) continue;
    u.link.target = pageId;
    if (u.link.anchor && !sections.has(u.link.anchor)) delete u.link.anchor;
    if (u.owner.kind === 'entry') entries.set(u.owner.id, { collectionId: u.owner.collectionId, entryId: u.owner.id });
    else defaults.add(place.id);
  }
  const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  return [
    ...[...defaults].map((collectionId): EditOperation => ({
      type: 'collection.update',
      collectionId,
      fields: next.collections[collectionId].settings.fields as unknown as Record<string, Record<string, unknown>>
    })),
    ...[...entries.values()].map(({ collectionId, entryId }): EditOperation => {
      const was: EntryDoc = state.collections[collectionId].entries[entryId];
      const now: EntryDoc = next.collections[collectionId].entries[entryId];
      const values = Object.fromEntries(Object.entries(now.values ?? {}).filter(([k, v]) => changed(v, was.values[k])));
      return {
        type: 'entry.update',
        collectionId,
        entryId,
        ...(changed(now.body, was.body) ? { body: now.body } : {}),
        ...(Object.keys(values).length ? { values } : {})
      };
    })
  ];
}
