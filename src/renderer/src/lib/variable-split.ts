/**
 * A code component's canvas handles (shared/part-variables.ts), and the split's own geometry. A `split` is the divider
 * a code component declares between two of its parts side by side, bound to a variable of a third (or of one of them)
 * that says how many of `of` shares the first takes; an `edge` (lib/variable-edge.ts) one side of a part's box. Dragged,
 * either shows each value on the page through the part's own variable and saves one `node.setStyle` of it at the size
 * being edited, as the canvas's other handles do. Plain functions, tested without a renderer: which handles a selection
 * draws, what a drag writes, where a divider is drawn, what a pointer position there sets, and how the readout says it.
 */
import type {
  ComponentDefinition,
  ComponentHandle,
  ElementRef,
  InstanceNode,
  OwnerRef,
  PartVariable,
  ProjectState,
  ResponsiveScope,
  SplitHandle
} from '@shared/types';
import { CONTAINER_SCOPES, isContainerScope, parseStyleScopeKey, type StyleValue } from '@shared/types';
import { cssNames } from '@shared/styles';
import {
  handleParts,
  handleShown,
  handlesProblems,
  liveVariables,
  partVariable,
  snapVariable,
  splitList,
  splitParts,
  variableKey,
  variableStep,
  isVariableStyleKey
} from '@shared/part-variables';
import { decodeItemId, treeFor } from '@shared/model';
import { itemStylesOf } from '@shared/item-styles';
import { photoVariants } from '@generator/photo-tone';
import { responsiveScopesAt, scopeAppliesAt, type ScreenSize as Size } from '@shared/responsive-scopes';
import type { FrameHandlePart, FrameHandleRow, FrameRect, FrameTrack } from './payload';
import type { SpacingTarget } from './spacing-drag';

/** A handle the selection offers now: the handle, its variable, where a drag writes, and the value the page shows. */
export interface VariableHandlePlan<H extends ComponentHandle = ComponentHandle> {
  handle: H;
  /** The key its value is stored under (`var:<id>`). */
  key: string;
  spec: PartVariable;
  target: SpacingTarget;
  /** The value at the size shown: the last one set for a size that reaches it, else for All sizes, else the default. */
  value: number;
  /** The value set at the size being edited, if any. */
  stored: number | undefined;
}
export type VariableSplitPlan = VariableHandlePlan<SplitHandle>;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * The handles drawn for a selection of a placement of `def`: all of them on the placement itself (its root), those that
 * name a part when one of the parts is selected, and with a part repeated for each item of a list selected, the splits
 * between two parts repeated for the items of that list (#5623): it is in one of their rows.
 */
export function handlesShownFor(def: Pick<ComponentDefinition, 'handles' | 'parts'>, partId: string | undefined): ComponentHandle[] {
  if (!partId || partId === 'root') return def.handles ?? [];
  const list = Object.hasOwn(def.parts, partId) ? def.parts[partId].list : undefined;
  return (def.handles ?? []).filter(
    (h) => handleParts(h).includes(partId) || (list !== undefined && h.kind === 'split' && splitList(def, h) === list)
  );
}

/**
 * The placement of a code component a selection is in, and the handles drawn for it: the placement itself, or one of
 * its parts, on a page, a shared header or footer or a collection's layout, each where the variant options the
 * placement shows are ones the handle and its variable belong to (handleShown). Null where it has none.
 */
export function selectedHandles(
  state: ProjectState,
  ref: ElementRef
): { def: ComponentDefinition; inst: InstanceNode; handles: ComponentHandle[] } | null {
  if (ref.owner.kind === 'component' || ref.slot !== undefined || ref.instancePath.length > 1) return null;
  const tree = treeFor(state, ref.owner);
  const id = ref.instancePath[0] ?? ref.nodeId;
  const inst = tree && Object.hasOwn(tree.nodes, id) ? tree.nodes[id] : undefined;
  if (inst?.kind !== 'instance') return null;
  const def = Object.hasOwn(state.components, inst.definitionId) ? state.components[inst.definitionId] : undefined;
  // Only handles this app can draw: one a hand-edited project holds that the loader would refuse draws nothing.
  if (def?.kind !== 'code' || !def.handles?.length || handlesProblems(def).length) return null;
  // The options it renders with: a Centered hero's light tone over a darkened picture is its Dark one.
  const chosen = photoVariants(state, def, inst);
  const handles = handlesShownFor(def, ref.instancePath.length ? ref.partId : undefined).filter((h) => handleShown(def, h, chosen));
  return handles.length ? { def, inst, handles } : null;
}

/**
 * Every part the page measures for the handles drawn for a selection, once each: a split between two parts repeated
 * for each item of a list is measured in one of its rows instead (handleRowsMeasure).
 */
export const handlesMeasure = (def: Pick<ComponentDefinition, 'parts'>, handles: ComponentHandle[]): string[] => [
  ...new Set(handles.filter((h) => h.kind !== 'split' || !splitList(def, h)).flatMap(handleParts))
];

/** A split between two parts repeated for each item of a list, as the page is asked to measure it in one row. */
export interface HandleRowAsk {
  between: [string, string];
  /** The item whose row it stands in, as the page names it (BridgeDesc.partItem); '' for the first row showing both. */
  item: string;
}

/**
 * The rows the page measures the splits between two repeated parts in: with a part of the same list selected in one of
 * its items (`partItem`, as the page names it), that item's row; else the first row that shows both.
 */
export function handleRowsMeasure(
  def: Pick<ComponentDefinition, 'parts'>,
  handles: ComponentHandle[],
  partId: string | undefined,
  partItem: string | undefined
): HandleRowAsk[] {
  const selectedList = partId && Object.hasOwn(def.parts, partId) ? def.parts[partId].list : undefined;
  return handles.flatMap((h) => {
    const list = h.kind === 'split' ? splitList(def, h) : undefined;
    if (h.kind !== 'split' || list === undefined) return [];
    return [{ between: [h.between[0], h.between[1]], item: selectedList === list && partItem ? partItem : '' }];
  });
}

/** The key the page reports a split's row under: its two parts' IDs. */
export const handleRowKey = (h: Pick<SplitHandle, 'between'>): string => `${h.between[0]},${h.between[1]}`;

/**
 * The measured parts a split's divider stands between, and the part holding them where it was measured apart from them
 * (its grid's tracks, its row and gap). Null where either is not shown, or where any of them is drawn at another size
 * than its tracks and gaps (scaled, rotated or zoomed): that split alone draws no divider, the others still do.
 */
export function splitMeasured(
  h: SplitHandle,
  parts: Record<string, FrameHandlePart>
): { a: FrameHandlePart; b: FrameHandlePart; holder: FrameHandlePart | undefined } | null {
  const a = Object.hasOwn(parts, h.between[0]) ? parts[h.between[0]] : undefined;
  const b = Object.hasOwn(parts, h.between[1]) ? parts[h.between[1]] : undefined;
  if (!a || !b) return null;
  const holder = Object.hasOwn(parts, h.part) && !h.between.includes(h.part) ? parts[h.part] : undefined;
  return a.distorted || b.distorted || holder?.distorted ? null : { a, b, holder };
}

/**
 * The parts a split between two parts repeated for each item of a list stands between, in the row the page measured
 * them in for `asked` (the item asked for, handleRowsMeasure), and the box laying the two out there; null where that row
 * does not show both, where it was measured for another ask, or where any of them is drawn at another size than its
 * tracks and gaps.
 */
export function splitRowMeasured(
  h: SplitHandle,
  rows: Record<string, FrameHandleRow> | null | undefined,
  asked: string
): { a: FrameHandlePart; b: FrameHandlePart; holder: FrameHandlePart | undefined; row: FrameHandleRow } | null {
  const key = handleRowKey(h);
  const row = rows && Object.hasOwn(rows, key) ? rows[key] : undefined;
  // Measured for another ask (the selection moved to another row's part): not this one's row.
  if (!row || row.asked !== asked) return null;
  return row.a.distorted || row.b.distorted || row.holder?.distorted ? null : { a: row.a, b: row.b, holder: row.holder, row };
}

/**
 * The CSS that lays out what a split drives, which a placement's own styles (Custom CSS among them) may write instead:
 * on the part holding the two, its columns; on each of the two, its place among them, and for a split of the space
 * after the gap, its own width in the row.
 */
const DRIVES: Record<SplitHandle['sizing'], { holder: RegExp; parts: RegExp }> = {
  tracks: { holder: /^grid-template(-columns)?$|^grid$|^display$/, parts: /^grid-(column|area)(-start|-end)?$/ },
  space: {
    holder: /^display$|^flex-(direction|flow|wrap)$|^grid-template(-columns)?$|^grid$/,
    parts: /^flex(-basis|-grow|-shrink)?$|^(min-|max-)?width$|^grid-(column|area)(-start|-end)?$/
  }
};

/**
 * Whether the placement's own styles for the part holding the two, or for either of them, write the layout the split
 * drives at the size shown (All sizes, a size whose rules reach it, or a container width): then the divider would not
 * move what it says, so none is drawn. For a split between two parts repeated for each item of a list, the part holding
 * them is the one the page measured laying out the row (`row.holderPart`), and the row's item's own styles for them
 * count as well: a row they pin draws none, while a row they leave still sets the value every row shares.
 */
function takenOver(def: ComponentDefinition, inst: InstanceNode, handle: SplitHandle, shown: Size, row?: FrameHandleRow): boolean {
  const drives = DRIVES[handle.sizing];
  const checks: Array<[string, RegExp[]]> = splitList(def, handle)
    ? [
        ...handle.between.map((id): [string, RegExp[]] => [id, [drives.parts]]),
        ...(row?.holderPart && !handle.between.includes(row.holderPart) ? [[row.holderPart, [drives.holder]] as [string, RegExp[]]] : [])
      ]
    : splitParts(handle).map((partId) => [
        partId,
        [...(partId === handle.part ? [drives.holder] : []), ...(handle.between.includes(partId) ? [drives.parts] : [])]
      ]);
  return checks.some(([partId, tests]) => {
    const shared = inst.overrides && Object.hasOwn(inst.overrides, partId) ? inst.overrides[partId] : undefined;
    // The row's own item's styles for the part, where it repeats: the holder's item is its own list's.
    const item = partId === row?.holderPart ? row.holderItem : row?.item;
    const list = Object.hasOwn(def.parts, partId) ? def.parts[partId].list : undefined;
    // A list connected to a collection shows its entries, which the page gives no item styles (as the generator writes).
    const kept = item && list !== undefined && !Object.hasOwn(inst.listSources ?? {}, list);
    const own = kept ? itemStylesOf(def, inst, partId, decodeItemId(item)) : undefined;
    return [shared, own].some((rs) => writesLayout(rs, tests, shown));
  });
}

/** Whether responsive styles `rs` write, at the size shown, a property one of `tests` matches. */
function writesLayout(rs: unknown, tests: RegExp[], shown: Size): boolean {
  if (!rs || typeof rs !== 'object') return false;
  return Object.entries(rs).some(([key, props]) => {
    const at = parseStyleScopeKey(key);
    if (!at || at.state || !(isContainerScope(at.scope) || scopeAppliesAt(at.scope, shown))) return false;
    if (!props || typeof props !== 'object') return false;
    return Object.entries(props).some(
      ([prop, v]) => !isVariableStyleKey(prop) && cssNames(prop, v as StyleValue).some((n) => tests.some((t) => t.test(n)))
    );
  });
}

/**
 * What dragging `handle` writes, or null where a drag could not show what it saves: an edit for another size than the
 * canvas shows, or one for All sizes that a size's own value reaching the shown size (or a container width's) would
 * keep from showing. A split whose layout the placement's own styles write is not drawn either; an edge whose side
 * nothing moves is found out by trying it on the page (lib/variable-edge.ts).
 */
export function planVariableHandle<H extends ComponentHandle>(
  def: ComponentDefinition,
  inst: InstanceNode,
  owner: OwnerRef,
  handle: H,
  scope: ResponsiveScope,
  shown: Size,
  row?: FrameHandleRow
): VariableHandlePlan<H> | null {
  if (scope !== 'base' && scope !== shown) return null;
  const key = variableKey(handle.variable);
  const spec = partVariable(def, handle.part, key);
  if (!spec) return null;
  const styles = inst.overrides && Object.hasOwn(inst.overrides, handle.part) ? inst.overrides[handle.part] : undefined;
  // As the page shows them: a value the variable no longer takes (a theme update narrowed it) is not written there.
  const live = styles ? liveVariables(def, handle.part, styles) : undefined;
  // Written under its CSS name there.
  const at = (scopeKey: string) => num((live as Record<string, Record<string, unknown> | undefined> | undefined)?.[scopeKey]?.[spec.css]);
  // Every scope whose rules reach the size shown, in the order they are written: Desktop's reach Wide (#5384).
  const reaching = responsiveScopesAt(shown);
  if (scope === 'base' && reaching.some((s) => s !== 'base' && at(s) !== undefined)) return null;
  if (CONTAINER_SCOPES.some((c) => at(c) !== undefined)) return null;
  if (handle.kind === 'split' && takenOver(def, inst, handle, shown, row)) return null;
  const value = [...reaching]
    .reverse()
    .map(at)
    .find((v) => v !== undefined);
  return {
    handle,
    key,
    spec,
    target: { owner, nodeId: inst.id, partId: handle.part, styles, offered: [key], everyItem: false },
    value: value ?? spec.default,
    stored: at(scope)
  };
}

/**
 * Where the divider between `a` (the first of the two parts) and `b` sits, in frame pixels, before a value places it:
 * midway between their facing edges, as tall as the taller of the two. `outerA` and `outerB` are the far edges of the
 * row the two share (the content box of the part that holds them, where it is a grid or a row of flex items, else
 * their own far edges), and `gap` the space between them there; `dir` is 1 where `a` is on the left (a drag right gives
 * it more) and -1 where it is on the right, as on a right-to-left page or a layout that shows it second. There is one
 * only where the two sit side by side: overlapping down the page and not across it.
 */
export interface SplitLine {
  x: number;
  top: number;
  height: number;
  outerA: number;
  outerB: number;
  gap: number;
  dir: 1 | -1;
}

/** The row the two parts share, as the page measured the part holding them: its content box across, and its gap. */
export interface SplitRow {
  x: number;
  width: number;
  gap?: number;
}

/** The divider between `a` and `b` (see SplitLine), or null where they are not side by side. */
export function splitLine(a: FrameRect, b: FrameRect, row?: SplitRow | null): SplitLine | null {
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  if (!(down > 0) || across > 0.5 || a.width <= 0 || b.width <= 0) return null;
  const aLeft = a.x + a.width / 2 < b.x + b.width / 2;
  const [left, right] = aLeft ? [a, b] : [b, a];
  const taller = a.height >= b.height ? a : b;
  const facing = Math.max(0, right.x - (left.x + left.width));
  const [from, to] = row && row.width > 0 ? [row.x, row.x + row.width] : [left.x, right.x + right.width];
  return {
    x: (left.x + left.width + right.x) / 2,
    top: taller.y,
    height: taller.height,
    outerA: aLeft ? from : to,
    outerB: aLeft ? to : from,
    gap: row?.gap ?? facing,
    dir: aLeft ? 1 : -1
  };
}

/** The grid's tracks across the page, left to right, from what the page reports in track order. */
const across = (cols: FrameTrack[]) => [...cols].sort((p, q) => p[0] - q[0]);

/**
 * The line between each two neighbouring tracks of a grid, left to right, with how many tracks lie on the first part's
 * side of it: midway across the gap between them.
 */
function gridLines(line: SplitLine, cols: FrameTrack[]): Array<{ x: number; n: number }> {
  const sorted = across(cols);
  const out: Array<{ x: number; n: number }> = [];
  for (let i = 1; i < sorted.length; i++) {
    const x = (sorted[i - 1][0] + sorted[i - 1][1] + sorted[i][0]) / 2;
    out.push({ x, n: line.dir === 1 ? i : sorted.length - i });
  }
  return out;
}

/**
 * How many of a grid's `cols` tracks the first part covers at `value` of `of`, as a `tracks` split's CSS lays it out:
 * round(cols × value / of), halves rounding up as CSS's round() does, leaving each part at least one. Whole numbers
 * throughout, so a value never lands on the wrong side of a half.
 */
export function tracksFor(value: number, of: number, cols: number): number {
  return Math.min(cols - 1, Math.max(1, Math.floor((2 * cols * value + of) / (2 * of))));
}

type Sizing = Pick<SplitHandle, 'of' | 'sizing'>;
const usable = (cols: FrameTrack[] | null | undefined): cols is FrameTrack[] => !!cols && cols.length >= 2;

/**
 * Where the divider stands for `value`, in frame pixels, as the component's CSS lays the two parts out: for a `tracks`
 * split, on the grid line after the tracks the first part covers (none where the page reports no grid); for a `space`
 * split, in the middle of the gap, the first part taking value / of of the row after it. Null where it cannot be
 * placed. The keyboard steps the divider to these places, so a drag's own rules decide what each step saves.
 */
export function splitXFor(line: SplitLine, value: number, h: Sizing, cols?: FrameTrack[] | null): number | null {
  if (h.sizing === 'tracks') {
    if (!usable(cols)) return null;
    const k = tracksFor(value, h.of, cols.length);
    return gridLines(line, cols).find((l) => l.n === k)?.x ?? null;
  }
  const room = Math.abs(line.outerB - line.outerA) - line.gap;
  if (!(room > 0)) return null;
  return line.outerA + line.dir * (line.gap / 2 + (room * value) / h.of);
}

/**
 * The value a divider at `x` (frame pixels) sets, on the variable's steps and within its bounds, the inverse of
 * splitXFor. A `tracks` split snaps to the grid line nearest the pointer and reads back the value that covers as many
 * tracks, keeping `current` where it does and else taking the one nearest that line's share of `of`; a `space` split
 * reads the pointer's share of the row after the gap. Null where the divider cannot be placed.
 */
export function splitValueAt(
  line: SplitLine,
  x: number,
  h: Sizing,
  spec: PartVariable,
  cols?: FrameTrack[] | null,
  current?: number
): number | null {
  if (h.sizing === 'tracks') {
    if (!usable(cols)) return null;
    // The lines some value covers the tracks up to (on a grid of more tracks than shares, not every line), and of those
    // the one nearest the pointer.
    const values = splitValues(spec);
    const at = new Map<number, number[]>();
    for (const v of values) {
      const n = tracksFor(v, h.of, cols.length);
      at.set(n, [...(at.get(n) ?? []), v]);
    }
    const lines = gridLines(line, cols).filter((l) => at.has(l.n));
    if (!lines.length) return null;
    const k = lines.reduce((best, l) => (Math.abs(l.x - x) < Math.abs(best.x - x) - 1e-9 ? l : best), lines[0]).n;
    const takes = at.get(k)!;
    if (current !== undefined && takes.includes(current)) return current;
    // Of the values that cover as many tracks, the one nearest the line's share of `of`.
    const ideal = (k * h.of) / cols.length;
    let best = takes[0];
    for (const v of takes) if (Math.abs(v - ideal) < Math.abs(best - ideal) - 1e-9) best = v;
    return best;
  }
  const room = Math.abs(line.outerB - line.outerA) - line.gap;
  if (!(room > 0)) return null;
  return snapVariable(spec, Math.round(((line.dir * (x - line.outerA) - line.gap / 2) / room) * h.of));
}

/** Every value a split's variable takes, lowest first: whole numbers from its min to its max (as splits require). */
export function splitValues(spec: PartVariable): number[] {
  const out: number[] = [];
  const step = variableStep(spec);
  for (let v = spec.min; v <= spec.max + 1e-9; v += step) out.push(snapVariable(spec, v));
  return [...new Set(out)];
}

/**
 * The readout for a value: each part's share, named, in the order they stand on the page, left to right (`dir` -1 where
 * the first is on the right), and the preset it is, if it is one ("Copy 5 and Picture 7, Balanced"). Without names, the
 * shares alone ("5 : 7"). A split between two parts repeated for each item of a list (`everyRow`) says the value is
 * every row's ("Copy 5 and Picture 7, Balanced, for every row").
 */
export function splitText(
  value: number,
  of: number,
  spec: PartVariable,
  dir: 1 | -1 = 1,
  names?: [string, string],
  everyRow = false
): string {
  const preset = spec.presets?.find((p) => Math.abs(p.value - value) < 1e-9);
  const shares: Array<[string | undefined, number]> = [
    [names?.[0], value],
    [names?.[1], of - value]
  ];
  if (dir === -1) shares.reverse();
  const said = names ? shares.map(([n, v]) => `${n} ${v}`).join(' and ') : shares.map(([, v]) => v).join(' : ');
  return `${said}${preset ? `, ${preset.label}` : ''}${everyRow ? ', for every row' : ''}`;
}
