/**
 * Component Studio's Compare board gives its room to the designs (#5924): every frame shows the band of the page round
 * the components' edges rather than the whole page's margins, and Fit picks the arrangement that shows the most
 * options whole in the board's room, then the largest scale, in rows and in a grid.
 */
import { describe, expect, it } from 'vitest';
import { BOARD_PAGE_EDGE, studioBoardCrop, studioBoardFit } from '../../src/renderer/src/lib/studio-board-fit';

const box = (x: number, width: number, height = 400) => ({ x, width, height });

describe('Compare board: the band of the page each frame shows (#5924)', () => {
  it('frames a narrow component with a strip of the page either side', () => {
    expect(studioBoardCrop(1280, [box(300, 680), box(300, 680)])).toStrictEqual({
      x: 300 - BOARD_PAGE_EDGE,
      width: 680 + BOARD_PAGE_EDGE * 2
    });
  });

  it('takes in every option’s component, the band reaching the furthest of them', () => {
    expect(studioBoardCrop(1280, [box(300, 680), box(200, 600), box(400, 700)])).toStrictEqual({
      x: 200 - BOARD_PAGE_EDGE,
      width: 1100 + BOARD_PAGE_EDGE - (200 - BOARD_PAGE_EDGE)
    });
  });

  it('shows the whole page for a component nearly as wide as it, or before any frame has measured', () => {
    expect(studioBoardCrop(1280, [box(0, 1280), box(0, 1280)])).toBeNull();
    expect(studioBoardCrop(1280, [box(40, 1200)])).toBeNull();
    expect(studioBoardCrop(1280, [undefined, undefined])).toBeNull();
    expect(studioBoardCrop(1280, [])).toBeNull();
  });

  it('frames round the options measured so far, while one out of view has not answered', () => {
    expect(studioBoardCrop(1280, [box(300, 680), undefined])).toStrictEqual({ x: 268, width: 744 });
  });

  it('keeps the band inside the page at its edges', () => {
    expect(studioBoardCrop(1280, [box(10, 500)])).toStrictEqual({ x: 0, width: 510 + BOARD_PAGE_EDGE });
  });
});

describe('Compare board: Fit in rows (#5924)', () => {
  const rows = { width: 1300, height: 600, page: 744, least: 0.3, gap: 16, label: 30 };

  it('shows every option side by side when they fit, as wide as a third of the board allows', () => {
    const fit = studioBoardFit({ ...rows, heights: [500, 500, 500] });
    expect(fit.columns).toBe(3);
    expect(fit.whole).toBe(3);
    expect(fit.scale).toBeCloseTo((1300 - 32) / 3 / 744, 5);
  });

  it('stacks short, wide components one above another, larger, when all of them still show whole', () => {
    // A full-width banner: three across would be a third of the size, one above another shows all three larger.
    const fit = studioBoardFit({ ...rows, page: 1280, least: 384 / 1280, heights: [240, 240, 240] });
    expect(fit.columns).toBe(1);
    expect(fit.whole).toBe(3);
    expect(fit.scale).toBeGreaterThan((1300 - 32) / 3 / 1280);
    // Every row under its name, and the gaps between them, fit the room.
    expect(3 * 30 + 2 * 16 + 3 * 240 * fit.scale).toBeLessThanOrEqual(600 + 0.5);
  });

  it('never goes under the readable least to show more, and never over full size', () => {
    const tall = studioBoardFit({ ...rows, heights: [5000, 5000, 5000] });
    expect(tall.scale).toBeGreaterThanOrEqual(0.3);
    const small = studioBoardFit({ ...rows, width: 4000, height: 4000, heights: [100, 100, 100] });
    expect(small.scale).toBe(1);
  });

  it('keeps a component too tall to show whole compared across a row, not alone at full size', () => {
    // A compact window at Phone width: one more pixel of content must not swap three frames side by side for one.
    const tall = { width: 1000, height: 417, page: 390, least: 160 / 390, gap: 16, label: 30 };
    for (const h of [850, 943, 944, 1000, 3000]) {
      const fit = studioBoardFit({ ...tall, heights: [h, h, h] });
      expect(fit.columns).toBe(3);
      expect(fit.scale).toBeGreaterThanOrEqual(160 / 390);
    }
  });

  it('counts each frame that shows whole, so one taller option does not stack the rest out of view', () => {
    const tall = { width: 1000, height: 417, page: 390, least: 160 / 390, gap: 16, label: 30 };
    for (const heights of [
      [850, 943, 850],
      [850, 944, 850],
      [850, 850, 944],
      [944, 850, 850]
    ]) {
      const fit = studioBoardFit({ ...tall, heights });
      expect(fit.columns).toBe(3);
    }
    expect(studioBoardFit({ ...tall, heights: [850, 944, 850] }).whole).toBe(2);
  });

  it('keeps every row of a fit clear of the frames rounding their heights up to the pixel', () => {
    const fit = studioBoardFit({ ...rows, page: 1280, least: 384 / 1280, heights: [240.4, 240.4, 240.4] });
    const card = Math.floor(1280 * fit.scale) / 1280;
    expect(3 * 30 + 2 * 16 + 3 * Math.ceil(240.4 * card)).toBeLessThanOrEqual(600);
  });

  it('decides by the width alone before any frame has measured', () => {
    const fit = studioBoardFit({ ...rows, heights: [null, null, null] });
    expect(fit).toStrictEqual({ columns: 3, scale: (1300 - 32) / 3 / 744, whole: 0 });
  });
});

describe('Compare board: Fit in a grid (#5924)', () => {
  const grid = { columns: 3, head: 56, rowHead: 112, rowGap: 32 };
  const phone = [400, 480, 590];

  it('shows every row whole when they fit readably', () => {
    const fit = studioBoardFit({
      width: 1300,
      height: 700,
      page: 390,
      least: 0.3,
      gap: 16,
      label: 0,
      heights: [...phone, ...phone, ...phone],
      grid: { ...grid }
    });
    expect(fit.columns).toBe(3);
    expect(fit.whole).toBe(9);
    expect(56 + 3 * 590 * fit.scale + 2 * 32).toBeLessThanOrEqual(700 + 0.5);
  });

  it('shows the first rows whole, larger, when all of them would be under the readable least', () => {
    const least = 180 / 390;
    const fit = studioBoardFit({
      width: 1300,
      height: 700,
      page: 390,
      least,
      gap: 16,
      label: 0,
      heights: [...phone, ...phone, ...phone],
      grid
    });
    expect(fit.scale).toBeGreaterThanOrEqual(least);
    expect(fit.whole).toBe(6);
    expect(56 + 2 * 590 * fit.scale + 32).toBeLessThanOrEqual(700 + 0.5);
  });

  it('counts a frame not measured yet as tall as the tallest measured in its column', () => {
    // Chromium holds back a frame out of view, so a grid's last row may not answer until it is scrolled to.
    const least = 180 / 390;
    const all = studioBoardFit({
      width: 1300,
      height: 700,
      page: 390,
      least,
      gap: 16,
      label: 0,
      heights: [...phone, ...phone, ...phone],
      grid
    });
    const partly = studioBoardFit({
      width: 1300,
      height: 700,
      page: 390,
      least,
      gap: 16,
      label: 0,
      heights: [...phone, ...phone, null, null, null],
      grid
    });
    expect(partly).toStrictEqual(all);
  });

  it('keeps its columns, as wide as the board allows, before any frame has measured', () => {
    const fit = studioBoardFit({ width: 1300, height: 700, page: 744, least: 0.3, gap: 16, label: 0, heights: Array(9).fill(null), grid });
    expect(fit).toStrictEqual({ columns: 3, scale: (1300 - 112 - 16 - 32) / 3 / 744, whole: 0 });
  });
});
