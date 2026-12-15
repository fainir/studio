/**
 * What taking a placement's picture away leaves on the page: some designs leave the image out while it has none, and
 * others always show it, so visitors see an empty frame. Found as Project health finds it (unfilledImages).
 */
import type { ListItem, OwnerRef, ProjectState } from '@shared/types';
import { isBinding } from '@shared/types';
import { shownValue } from '@shared/required';
import { treeFor } from '@shared/model';
import { placedItemIndex } from '@engine/install';
import { unfilledImages, type PlacementField } from '@generator/checks';

/** Said on Remove, before it is pressed, where the design keeps the picture's place. */
export const LEAVES_FRAME = 'Leaves an empty frame on the page. The picture stays in Assets';
/** Said in the card while such a picture is missing. */
export const EMPTY_FRAME_NOTE = 'Visitors see an empty frame here until you choose a picture. The frame is part of the component’s design.';

/** The placement's field an image editor's place (FieldHome's key) names, when it is one of `nodeId`'s own. */
export function placedImageField(key: string, owner: OwnerRef, nodeId: string): PlacementField | null {
  const root = `${owner.kind}:${owner.id}:${nodeId}|prop:`;
  if (!key.startsWith(root)) return null;
  const [prop, part, ...deeper] = key.slice(root.length).split('|');
  if (!prop || deeper.length) return null;
  if (part === undefined) return { prop };
  if (part.startsWith('field:')) return { prop, field: part.slice('field:'.length) };
  const at = part.lastIndexOf(':');
  return part.startsWith('item:') && at > 'item:'.length
    ? { prop, itemId: part.slice('item:'.length, at), field: part.slice(at + 1) }
    : null;
}

/** Whether the page shows an empty frame for this image field of a placement while no picture is chosen in it. */
export function leavesEmptyFrame(state: ProjectState, owner: OwnerRef, nodeId: string, at: PlacementField): boolean {
  if (owner.kind === 'component') return false;
  const tree = treeFor(state, owner);
  const node = tree && Object.hasOwn(tree.nodes, nodeId) ? tree.nodes[nodeId] : undefined;
  if (!tree || node?.kind !== 'instance' || !Object.hasOwn(state.components, node.definitionId)) return false;
  const { properties } = state.components[node.definitionId];
  const schema = Object.hasOwn(properties, at.prop) ? properties[at.prop] : undefined;
  if (!schema) return false;
  const held = Object.hasOwn(node.props, at.prop) ? node.props[at.prop] : schema.default;
  if (isBinding(held)) return false;
  // Never marked decorative, whatever the field holds: Project health passes over those, but the frame shows all the same.
  const empty = { assetId: null, alt: '' };
  let value: unknown = empty;
  let itemId: string | undefined;
  if (at.itemId !== undefined) {
    if (!Array.isArray(held)) return false;
    const items = held as ListItem[];
    const index = placedItemIndex(items, owner, nodeId, at.itemId);
    if (index < 0) return false;
    itemId = items[index].id;
    value = items.map((it, i) => (i === index ? { ...it, [at.field!]: empty } : it));
  } else if (at.field !== undefined) value = { ...(shownValue(schema, held) as object), [at.field]: empty };
  // In its whole tree, so a placement inside something hidden leaves nothing for visitors to see.
  const cleared = { ...node, props: { ...node.props, [at.prop]: value } };
  return unfilledImages(state, { ...tree, nodes: { ...tree.nodes, [nodeId]: cleared } }).some(
    ({ nodeId: id, field }) => id === nodeId && field?.prop === at.prop && field.itemId === itemId && field.field === at.field
  );
}
