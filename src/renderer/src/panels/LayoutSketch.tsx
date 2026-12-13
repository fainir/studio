import type { CSSProperties } from 'react';
import type { InsertSpec } from '@shared/insert-search';
import { LAYOUT_STARTERS } from '@shared/insert-ops';

/** A cell of a layout's sketch: the tracks it spans across and down, and whether it is pinned to the top (a sticky sidebar). */
export interface SketchCell {
  across: number;
  down: number;
  pinned?: boolean;
}

/** What a column layout looks like on desktop: its tracks and its cells, or a Row's run of items side by side. */
export type LayoutShape = { kind: 'grid'; columns: number; rows: number; cells: SketchCell[]; tracks?: boolean } | { kind: 'row' };

const whole = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * The shape a column layout inserts as, read from what it makes (insert-ops' LAYOUT_STARTERS) at desktop width: two to
 * four even columns, a twelve-track starter's spans (with its tracks drawn under a single full-width cell, so it reads as
 * a grid rather than one box), the bento's wide and tall tiles, and a sidebar pinned at the top. A plain Grid is drawn as
 * its four empty cells and a Row as items side by side; null for anything that is not a layout.
 */
export function layoutShape(spec: InsertSpec): LayoutShape | null {
  if (spec.primitive === 'row') return { kind: 'row' };
  if (spec.primitive !== 'grid') return null;
  if (spec.starter && Object.hasOwn(LAYOUT_STARTERS, spec.starter)) {
    const layout = LAYOUT_STARTERS[spec.starter];
    const columns = whole(layout.styles.desktop?.columns, 1);
    const cells = layout.cells.map((c): SketchCell => {
      const d = c.styles?.desktop ?? {};
      return {
        across: Math.min(columns, whole(d.columnSpan, 1)),
        down: whole(d.rowSpan, 1),
        ...(d.position === 'sticky' ? { pinned: true } : {})
      };
    });
    // The rows the cells fill, placed as a grid places them: across, wrapping, each tall cell holding its column below.
    let rows = 1;
    const filled: boolean[][] = [];
    let r = 0;
    let col = 0;
    for (const c of cells) {
      for (;;) {
        if (col + c.across > columns) {
          r++;
          col = 0;
          continue;
        }
        const free = [...Array(c.down)].every((_, dr) => [...Array(c.across)].every((_, dc) => !filled[r + dr]?.[col + dc]));
        if (free) break;
        col++;
      }
      for (let dr = 0; dr < c.down; dr++) for (let dc = 0; dc < c.across; dc++) (filled[r + dr] ??= [])[col + dc] = true;
      rows = Math.max(rows, r + c.down);
      col += c.across;
    }
    return { kind: 'grid', columns, rows, cells, ...(cells.length === 1 && columns > 1 ? { tracks: true } : {}) };
  }
  const columns = spec.columns && Number.isInteger(spec.columns) && spec.columns > 1 ? spec.columns : 0;
  if (columns) return { kind: 'grid', columns, rows: 1, cells: [...Array(columns)].map(() => ({ across: 1, down: 1 })) };
  return { kind: 'grid', columns: 2, rows: 2, cells: [...Array(4)].map(() => ({ across: 1, down: 1 })) };
}

/** A wireframe of a column layout, in the manner of Insert's section sketches; nothing for what is not a layout. */
export function LayoutSketch({ spec }: { spec: InsertSpec }) {
  const shape = layoutShape(spec);
  if (!shape) return null;
  if (shape.kind === 'row')
    return (
      <span className="layout-sketch row" aria-hidden="true">
        <i style={{ flexGrow: 3 }} />
        <i style={{ flexGrow: 2 }} />
        <i style={{ flexGrow: 2.5 }} />
      </span>
    );
  // One row of cells takes a track each, as wide as its share, so the gaps fall only between cells: on twelve tracks the
  // eleven gaps would eat a small sketch's width and even out a 5 / 7 split.
  const flat = shape.rows === 1 && !shape.tracks;
  return (
    <span
      className={`layout-sketch${shape.tracks ? ' tracks' : ''}`}
      aria-hidden="true"
      // The tracks, when drawn, are a thin rule of ticks under the cells.
      style={
        {
          gridTemplateColumns: flat ? shape.cells.map((c) => `${c.across}fr`).join(' ') : `repeat(${shape.columns}, 1fr)`,
          gridTemplateRows: shape.tracks ? '1fr 3px' : `repeat(${shape.rows}, 1fr)`
        } as CSSProperties
      }
    >
      {shape.cells.map((c, i) => (
        <i
          key={i}
          className={c.pinned ? 'pinned' : undefined}
          style={flat ? undefined : { gridColumn: `span ${c.across}`, gridRow: `span ${c.down}` }}
        />
      ))}
      {shape.tracks && [...Array(shape.columns)].map((_, i) => <i key={`t${i}`} className="track" />)}
    </span>
  );
}
