import type { CSSProperties } from 'react';
import type { InsertSpec } from '@shared/insert-search';
import { layoutShape } from '../lib/layout-shape';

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
