/**
 * Links a redesign left going to a page of the earlier site (shared/former-pages.ts, #5933), pointed at a page of this one
 * from Project health: what the choice changes, as the edits that change it.
 */
import type { EditOperation } from '@shared/ops';
import type { EntryDoc, ProjectState } from '@shared/types';
import type { Diagnostic } from '@shared/api';
import { findEntry, isSyncedCollection } from '@shared/collections';
import { contentModeOn } from '@shared/content-mode';
import { formerPageLinkUses, type PageLinkUse } from '@engine/page-links';
import { pageIds } from '@generator/checks';

/** The finding a choice is made from: what holds the link, and where in it (engine/collections.ts, linkProblems). */
type Finding = Pick<Diagnostic, 'owner' | 'site'>;

/**
 * Whether the link can be changed here: an entry synced from an external source is changed there, and a field's default is
 * the site's design, which Content mode protects. Links anywhere else are never carried over by a redesign.
 */
const editable = (state: ProjectState, u: PageLinkUse) =>
  u.owner.kind === 'entry'
    ? !isSyncedCollection(state.collections[u.owner.collectionId]?.settings)
    : u.owner.kind === 'template' && !contentModeOn(state);

/** The links in the one place a finding names: an entry's text, a field or a list's cell, or a field's default. */
function linksAt(state: ProjectState, { owner, site = '' }: Finding): Set<unknown> {
  const [part, key, row, cell] = site.slice(0, site.lastIndexOf('|page|')).split('|');
  const of = (v: unknown, k: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined);
  let value: unknown;
  if (owner?.kind === 'entry') {
    const entry = findEntry(state, owner.id)?.entry;
    value = part === 'body' ? entry?.body : entry?.values?.[key];
    if (row !== undefined)
      value = of(
        (value as Array<{ id?: unknown }> | undefined)?.find((r) => r?.id === row),
        cell
      );
  } else if (owner?.kind === 'collection') {
    const field = state.collections[owner.id]?.settings.fields?.[key];
    value = row === undefined ? field?.default : of(of(of(field, 'fields'), row), 'default');
  }
  const out = new Set<unknown>();
  const walk = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    out.add(v);
    Object.values(v).forEach(walk);
  };
  walk(value);
  return out;
}

/** Whether links to the earlier page `formerId` can be changed here: where the finding is, and anywhere else. */
export function formerLinkPlaces(state: ProjectState, formerId: string, finding: Finding): { here: boolean; elsewhere: boolean } {
  const out = { here: false, elsewhere: false };
  const at = linksAt(state, finding);
  for (const u of formerPageLinkUses(state, new Set([formerId]))) if (editable(state, u)) out[at.has(u.link) ? 'here' : 'elsewhere'] = true;
  return out;
}

/**
 * The edits that point links to the earlier page `formerId` at `pageId`: those in the place `finding` names, or every one
 * that can be changed here without it. A section is kept only when the page has it. `state` is left as it is.
 */
export function repointFormerLinks(state: ProjectState, formerId: string, pageId: string, finding?: Finding): EditOperation[] {
  const next: ProjectState = { ...state, collections: structuredClone(state.collections) };
  const sections = pageIds(state, pageId);
  const entries = new Map<string, { collectionId: string; entryId: string }>();
  const defaults = new Set<string>();
  const at = finding && linksAt(next, finding);
  for (const u of formerPageLinkUses(next, new Set([formerId]))) {
    if (!editable(state, u) || (at && !at.has(u.link))) continue;
    u.link.target = pageId;
    if (u.link.anchor && !sections.has(u.link.anchor)) delete u.link.anchor;
    if (u.owner.kind === 'entry') entries.set(u.owner.id, { collectionId: u.owner.collectionId, entryId: u.owner.id });
    else defaults.add(u.owner.id);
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
