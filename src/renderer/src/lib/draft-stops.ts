/**
 * Which page links, at the place being edited, stop the website export (#5849): those Project health reports as going
 * to a draft (publicationPlan), so a draft's own links, and links nothing published shows, are not flagged.
 */
import type { ElementRef, ProjectState } from '@shared/types';
import { publicationPlan, type DraftLink } from '@generator/checks';
import { treeFor } from '@shared/model';
import { holdingMode } from '@shared/site-visibility';
import { isDraftEntry, findEntry } from '@shared/collections';

/**
 * Where link fields are edited: an element of the canvas's selection, or an entry's own fields in the writer. A link
 * is told apart by its element, not its field: a second link of the same element to the same draft is flagged with it.
 */
export type LinkPlace = Pick<ElementRef, 'owner' | 'instancePath' | 'nodeId'> | { collectionId: string; entryId: string };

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

function at(state: ProjectState, place: LinkPlace): (l: DraftLink) => boolean {
  if ('entryId' in place) {
    const found = findEntry(state, place.entryId);
    if (!found || isDraftEntry(found.entry)) return () => false;
    // A link field is shown by the collection's layout; text and list rows are the entry's own.
    return (l) =>
      (l.owner.kind === 'entry' && l.owner.id === place.entryId) || (l.owner.kind === 'template' && l.owner.id === place.collectionId);
  }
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

/**
 * Whether a link to page `pageId`, edited at `place`, stops the website export. The site's links are read once, and
 * only when a draft is asked about.
 */
export function draftStopsAt(state: ProjectState, place: LinkPlace): (pageId: string) => boolean {
  let stops: Set<string> | undefined;
  return (pageId) => {
    // Coming soon and maintenance publish one page of their own, so no link holds the website back.
    stops ??= new Set(
      holdingMode(state.site)
        ? []
        : publicationPlan(state)
            .draftLinks.filter(at(state, place))
            .flatMap((l) => l.pageId ?? [])
    );
    return stops.has(pageId);
  };
}
