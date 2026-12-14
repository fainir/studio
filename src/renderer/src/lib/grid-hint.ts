import type { FrameLayout, FrameRect } from './payload';

/**
 * The grid area the Inspector has under the pointer or keyboard focus (#5940): an area in a grid map or the Named areas
 * list, or one a grid item could be placed in, so the canvas can outline where it is on the page. Drawn over the page
 * only; it changes nothing.
 */
export interface GridHint {
  name: string;
  /** Its first and last column and row, counted from 1. */
  columnStart: number;
  columnEnd: number;
  rowStart: number;
  rowEnd: number;
  /** Whose tracks: the selected grid's own, or (`parent`) the grid around the selected item. */
  target: 'self' | 'parent';
}

let entries: Array<{ hint: GridHint; by: 'pointer' | 'focus' }> = [];
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((f) => f());
};

/** Say an area is pointed at or focused; the returned function takes it back. The pointer's wins over focus's. */
export function showGridHint(hint: GridHint, by: 'pointer' | 'focus' = 'pointer'): () => void {
  const entry = { hint, by };
  entries = [...entries, entry];
  changed();
  return () => {
    if (!entries.includes(entry)) return;
    entries = entries.filter((e) => e !== entry);
    changed();
  };
}

export const gridHint = (): GridHint | null =>
  (entries.findLast((e) => e.by === 'pointer') ?? entries.findLast((e) => e.by === 'focus'))?.hint ?? null;
export function subscribeGridHint(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export const gridHintVersion = () => version;

/**
 * Where an area sits on the page, in frame pixels: over the tracks the selected item's grid is laid out in (`parent`),
 * or the selected grid's own, which start at its content box's start edge (`rtl`: its right) and are spaced by its gaps. Null where the page
 * did not measure the tracks the area reaches.
 */
export function gridHintRect(layout: FrameLayout, h: GridHint, rtl = false): FrameRect | null {
  const span = (tracks: Array<[number, number]>, a: number, b: number): [number, number] | null => {
    const picked = tracks.slice(a - 1, b);
    if (a < 1 || picked.length !== b - a + 1) return null;
    const from = Math.min(...picked.map(([f]) => f));
    return [from, Math.max(...picked.map(([f, s]) => f + s)) - from];
  };
  let cols: Array<[number, number]>;
  let rows: Array<[number, number]>;
  if (h.target === 'parent') {
    if (!layout.cell) return null;
    cols = layout.cell.cols;
    rows = layout.cell.rows;
  } else {
    if (layout.kind !== 'grid' || !layout.inner || !layout.packedCols || !layout.packedRows) return null;
    const lay = (sizes: number[], start: number, gap: number, back: boolean): Array<[number, number]> => {
      let at = start;
      return sizes.map((size) => {
        const from = back ? at - size : at;
        at = back ? at - size - gap : at + size + gap;
        return [from, size];
      });
    };
    const inner = layout.inner;
    // A right-to-left grid's first column is on the right.
    cols = lay(layout.cols, rtl ? inner.x + inner.width : inner.x, layout.columnGap ?? 0, rtl);
    rows = lay(layout.rows, inner.y, layout.rowGap ?? 0, false);
  }
  const x = span(cols, h.columnStart, h.columnEnd);
  const y = span(rows, h.rowStart, h.rowEnd);
  return x && y ? { x: x[0], y: y[0], width: x[1], height: y[1] } : null;
}

/**
 * Pointer and focus handlers that show an area on the canvas while its control is pointed at or focused, for a
 * component to spread on each area's control; `clear` takes back whatever is still shown (call it on unmount).
 */
export function gridHintHandlers(target: GridHint['target']) {
  const held: Partial<Record<'pointer' | 'focus', () => void>> = {};
  const set = (by: 'pointer' | 'focus', hint: GridHint | null) => {
    held[by]?.();
    held[by] = hint ? showGridHint(hint, by) : undefined;
  };
  return {
    on: (area: Omit<GridHint, 'target'>) => {
      const hint = { ...area, target };
      return {
        onPointerEnter: () => set('pointer', hint),
        onPointerLeave: () => set('pointer', null),
        onFocus: () => set('focus', hint),
        onBlur: () => set('focus', null)
      };
    },
    clear: () => {
      set('pointer', null);
      set('focus', null);
    }
  };
}
