import { describe, expect, it } from 'vitest';
import { BASICS, basicSpec } from '@shared/insert-search';
import { layoutShape, rowsFilled } from '../../src/renderer/src/lib/layout-shape';

const shape = (id: string) => layoutShape(basicSpec(BASICS.find((b) => b.id === id)!));

describe('the sketch of a column layout (#5670)', () => {
  it('draws each layout the + offers, and nothing for what is not one', () => {
    for (const b of BASICS) expect(!!layoutShape(basicSpec(b)), b.name).toBe(!!b.layout);
  });

  it('draws even columns as that many equal cells', () => {
    expect(shape('columns-3')).toEqual({ kind: 'grid', columns: 3, rows: 1, cells: [1, 2, 3].map(() => ({ across: 1, down: 1 })) });
    expect(shape('columns-4')).toEqual({ kind: 'grid', columns: 12, rows: 1, cells: [1, 2, 3, 4].map(() => ({ across: 3, down: 1 })) });
  });

  it('draws a split by its spans of the twelve tracks, so 5 / 7 and 7 / 5 mirror each other', () => {
    expect(shape('split-5-7')).toMatchObject({ columns: 12, rows: 1, cells: [{ across: 5 }, { across: 7 }] });
    expect(shape('split-7-5')).toMatchObject({ columns: 12, rows: 1, cells: [{ across: 7 }, { across: 5 }] });
  });

  it('pins the sidebar to the top of its column, as it stays below the site header', () => {
    expect(shape('sidebar-4-8')).toMatchObject({ cells: [{ across: 4, pinned: true }, { across: 8 }] });
    const sidebar = shape('sidebar-4-8');
    expect(sidebar?.kind === 'grid' ? sidebar.cells[1].pinned : 'not a grid').toBeUndefined();
  });

  it('draws the twelve-column grid as its one cell over its twelve tracks', () => {
    expect(shape('grid-12')).toEqual({ kind: 'grid', columns: 12, rows: 1, cells: [{ across: 12, down: 1 }], tracks: true });
  });

  it('draws the bento as a wide tile, a tall one beside it, and two under the wide one, on two rows', () => {
    expect(shape('bento')).toEqual({
      kind: 'grid',
      columns: 3,
      rows: 2,
      cells: [
        { across: 2, down: 1 },
        { across: 1, down: 2 },
        { across: 1, down: 1 },
        { across: 1, down: 1 }
      ]
    });
  });

  it('draws a plain Grid as four empty cells and a Row as items side by side', () => {
    expect(shape('grid')).toEqual({ kind: 'grid', columns: 2, rows: 2, cells: [1, 2, 3, 4].map(() => ({ across: 1, down: 1 })) });
    expect(shape('columns-2')).toEqual({ kind: 'grid', columns: 2, rows: 1, cells: [1, 2].map(() => ({ across: 1, down: 1 })) });
    expect(shape('row')).toEqual({ kind: 'row' });
  });

  it('counts the rows a grid places its cells on, stepping past the tracks a tall cell still holds', () => {
    const one = { across: 1, down: 1 };
    // A tall cell in the first column: the third cell goes beside it, so the fourth wraps to a third row.
    expect(rowsFilled(2, [{ across: 1, down: 2 }, one, one, one])).toBe(3);
    expect(rowsFilled(2, [one, one, one])).toBe(2);
    expect(rowsFilled(3, [{ across: 5, down: 1 }, one])).toBe(2);
    expect(rowsFilled(3, [])).toBe(1);
  });
});
