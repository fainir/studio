/**
 * Which page links, at the place being edited, stop the website export (#5849): those Project health reports as going
 * to a draft (publicationPlan), so a draft's own links, and links nothing published shows, are not flagged.
 */
import type { ElementRef, ProjectState } from '@shared/types';
import { publicationPlan, type DraftLink } from '@generator/checks';
import { treeFor } from '@shared/model';
import { holdingMode } from '@shared/site-visibility';
import { isDraftEntry } from '@shared/collections';

/**
 * Where link fields are edited: an element of the canvas's selection, or one field of an entry in the writer. An
 * element's link is told apart by its element, not its field: a second link of the same element to the same draft is
 * flagged with it.
 */
export type LinkPlace = Pick<ElementRef, 'owner' | 'instancePath' | 'nodeId'> | EntryField;

interface EntryField {
  collectionId: string;
  entryId: string;
  field: string;
}

/** Whether component `id` places component `target`, at any depth (or is it). */
function places(state: ProjectState, id: string, target: string, seen = new Set<string>()): boolean {
  if (id === target) return true;
  if (seen.has(id) || !Object.hasOwn(state.components, id)) return false;
  seen.add(id);
  const def = state.components[id];
  return (
    def.kind === 'managed' &&
    Object.values(def.tree?.nodes ?? {}).some((n) => n.kind === 'instance' && places(state, n.definitionId, target, seen))
  );
}

function at(state: ProjectState, place: Pick<ElementRef, 'owner' | 'instancePath' | 'nodeId'>): (l: DraftLink) => boolean {
  const { owner } = place;
  const nodeId = place.instancePath[0] ?? place.nodeId;
  // In a component's own design, the placements of it on the website.
  if (owner.kind === 'component')
    return (l) => {
      const node = l.owner.kind === 'entry' ? undefined : treeFor(state, { kind: l.owner.kind, id: l.owner.id })?.nodes[l.nodeId];
      return node?.kind === 'instance' && places(state, node.definitionId, owner.id);
    };
  return (l) => l.owner.kind === owner.kind && l.owner.id === owner.id && l.nodeId === nodeId;
}

/** A field's value with every link to page `pageId` in it going nowhere. */
function unlinked(value: unknown, pageId: string): unknown {
  if (Array.isArray(value)) return value.map((v) => unlinked(v, pageId));
  if (!value || typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  if (o.type === 'page' && o.target === pageId) return { type: 'none', target: '' };
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, unlinked(v, pageId)]));
}

/** `state` with the links to page `pageId` taken out of one field of the collection's entries `which` picks. */
function without(state: ProjectState, place: EntryField, pageId: string, which: (entryId: string) => boolean): ProjectState {
  const collection = state.collections[place.collectionId];
  const fallback = collection.settings.fields[place.field]?.default;
  const entries = Object.fromEntries(
    Object.entries(collection.entries).map(([id, e]) => {
      if (!which(id)) return [id, e];
      const value = e.values && Object.hasOwn(e.values, place.field) ? e.values[place.field] : fallback;
      return [id, { ...e, values: { ...e.values, [place.field]: unlinked(value, pageId) } }];
    })
  ) as typeof collection.entries;
  return { ...state, collections: { ...state.collections, [place.collectionId]: { ...collection, entries } } };
}

/**
 * Whether an entry's field is one of the things holding the export: the site has fewer links to the draft without its
 * own. An entry's value shows wherever a layout or a connected list takes it, so it is tried rather than traced.
 */
function fieldStops(state: ProjectState, place: EntryField, pageId: string): boolean {
  const collection = Object.hasOwn(state.collections ?? {}, place.collectionId) ? state.collections[place.collectionId] : undefined;
  const entry = collection && Object.hasOwn(collection.entries, place.entryId) ? collection.entries[place.entryId] : undefined;
  if (!entry || isDraftEntry(entry)) return false;
  const count = (s: ProjectState) => publicationPlan(s).draftLinks.filter((l) => l.pageId === pageId).length;
  // The other entries' links go first: the report names a layout's button once, whichever entries fill it.
  const alone = without(state, place, pageId, (id) => id !== place.entryId);
  return count(alone) > count(without(alone, place, pageId, (id) => id === place.entryId));
}

/**
 * Whether a link to page `pageId`, edited at `place`, stops the website export. The site's links are read only when a
 * draft is asked about, and once for each.
 */
export function draftStopsAt(state: ProjectState, place: LinkPlace): (pageId: string) => boolean {
  const known = new Map<string, boolean>();
  let pages: Set<string> | undefined;
  const stops = (pageId: string) => {
    // Coming soon and maintenance publish one page of their own, so no link holds the website back.
    if (holdingMode(state.site)) return false;
    if ('field' in place) return fieldStops(state, place, pageId);
    pages ??= new Set(
      publicationPlan(state)
        .draftLinks.filter(at(state, place))
        .flatMap((l) => l.pageId ?? [])
    );
    return pages.has(pageId);
  };
  return (pageId) => {
    let found = known.get(pageId);
    if (found === undefined) known.set(pageId, (found = stops(pageId)));
    return found;
  };
}
