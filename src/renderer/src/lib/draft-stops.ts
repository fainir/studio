/**
 * Which page links, at the place being edited, stop the website export (#5849): those Project health reports as going
 * to a draft (publicationPlan), so a draft's own links, and links nothing published shows, are not flagged.
 */
import type { Collection, ElementRef, ListProp, ProjectState } from '@shared/types';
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

/*
 * A layout, a connected list or a slot can take a link anywhere, with conditions of its own, so it is tried rather than
 * traced: the link is pointed at a draft of its own, a probe, and the export is asked whether anything goes there.
 */

/** A value with every link to page `from` in it pointed at page `to`. */
function retargeted<T>(value: T, from: string, to: string): T {
  if (Array.isArray(value)) return value.map((v) => retargeted(v, from, to)) as T;
  if (!value || typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  if (o.type === 'page' && o.target === from) return { ...o, target: to } as T;
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, retargeted(v, from, to)])) as T;
}

/** Which of `probes` (copies of the draft `pageId`, by their IDs) the website export reports a link to in `state`. */
function reported(state: ProjectState, pageId: string, probes: string[]): Set<string> {
  const draft = state.pages[pageId];
  const pages = { ...state.pages };
  for (const id of probes) pages[id] = { ...draft, id, route: `/${id}/` };
  const site = { ...state.site, pageOrder: [...state.site.pageOrder, ...probes] };
  return new Set(publicationPlan({ ...state, pages, site }).draftLinks.flatMap((l) => l.pageId ?? []));
}

/** A list field's rows with the link cells they leave to the field's default filled in, as the website reads them. */
function withCellDefaults(value: unknown, schema: Collection['settings']['fields'][string]): unknown {
  if (schema.type !== 'list' || !Array.isArray(value)) return value;
  const defaults = Object.entries((schema as ListProp).fields ?? {}).flatMap(([name, f]) =>
    f.type === 'link' && f.default !== undefined ? [[name, f.default] as const] : []
  );
  return value.map((row) => ({ ...Object.fromEntries(defaults), ...(row as object) }));
}

/** The entry fields found to hold the export back, for each project as one schedule clock has it. */
const tried = new WeakMap<ProjectState, Map<string, Set<string>>>();

/**
 * The fields of an entry whose links to page `pageId` stop the export: each is pointed at a probe of its own, all of
 * them read in one pass over the site.
 */
function stoppingFields(state: ProjectState, place: EntryField, pageId: string, clock: number): Set<string> {
  const byEntry = tried.get(state) ?? new Map<string, Set<string>>();
  tried.set(state, byEntry);
  const key = JSON.stringify([place.collectionId, place.entryId, pageId, clock]);
  const known = byEntry.get(key);
  if (known) return known;
  const collection = Object.hasOwn(state.collections ?? {}, place.collectionId) ? state.collections[place.collectionId] : undefined;
  const entry = collection && Object.hasOwn(collection.entries, place.entryId) ? collection.entries[place.entryId] : undefined;
  let found = new Set<string>();
  if (collection && entry && !isDraftEntry(entry)) {
    const values = { ...entry.values };
    const probes = new Map<string, string>();
    Object.entries(collection.settings.fields).forEach(([name, schema], i) => {
      const value = withCellDefaults(Object.hasOwn(values, name) ? values[name] : schema.default, schema);
      const probe = `so-probe-${i}`;
      const next = retargeted(value, pageId, probe);
      if (JSON.stringify(next) === JSON.stringify(value)) return;
      values[name] = next as (typeof values)[string];
      probes.set(probe, name);
    });
    if (probes.size) {
      const entries = { ...collection.entries, [place.entryId]: { ...entry, values } };
      const collections = { ...state.collections, [place.collectionId]: { ...collection, entries } };
      found = new Set([...reported({ ...state, collections }, pageId, [...probes.keys()])].flatMap((id) => probes.get(id) ?? []));
    }
  }
  byEntry.set(key, found);
  return found;
}

/**
 * Whether one node of a component's design holds the export back with its link to page `pageId`; undefined when the
 * node has none of its own (a property's default, say).
 */
function designStops(state: ProjectState, componentId: string, nodeId: string, pageId: string): boolean | undefined {
  const def = Object.hasOwn(state.components, componentId) ? state.components[componentId] : undefined;
  if (def?.kind !== 'managed' || !def.tree || !Object.hasOwn(def.tree.nodes, nodeId)) return undefined;
  const node = def.tree.nodes[nodeId];
  const next = retargeted(node, pageId, 'so-probe');
  if (JSON.stringify(next) === JSON.stringify(node)) return undefined;
  const tree = { ...def.tree, nodes: { ...def.tree.nodes, [nodeId]: next } };
  const components = { ...state.components, [componentId]: { ...def, tree } };
  return reported({ ...state, components }, pageId, ['so-probe']).has('so-probe');
}

/**
 * Whether a link to page `pageId`, edited at `place`, stops the website export. The site's links are read only when a
 * draft is asked about, and once for each.
 */
export function draftStopsAt(state: ProjectState, place: LinkPlace, clock = 0): (pageId: string) => boolean {
  const known = new Map<string, boolean>();
  let pages: Set<string> | undefined;
  const stops = (pageId: string) => {
    // Coming soon and maintenance publish one page of their own, so no link holds the website back.
    if (holdingMode(state.site)) return false;
    if ('field' in place) return stoppingFields(state, place, pageId, clock).has(place.field);
    if (place.owner.kind === 'component' && !place.instancePath.length) {
      const own = designStops(state, place.owner.id, place.nodeId, pageId);
      if (own !== undefined) return own;
    }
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
