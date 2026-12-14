/**
 * How Component Studio's board lays its frames out at Fit (#5924), pure for the tests: the band of the page each frame
 * shows, and the arrangement and scale that show the most options whole in the board's room.
 *
 * Every frame's page is laid out at the editor's width (`viewport`), so its breakpoints are the real ones. The board
 * draws the same band of it in every frame: from the leftmost edge any option's component reaches to the rightmost,
 * with a strip of the page either side, so a narrow design is not drawn small in a page of margin, every frame keeps
 * one scale, and options of different widths keep their real difference. A component as wide as the page (a full-width
 * section, most things at Phone) shows the page's whole width.
 */

/** One frame's component as measured on its page, in the page's pixels: how tall (from the page's top), and across. */
export interface StudioBoardBox {
  height: number;
  x: number;
  width: number;
}

/** The page kept either side of the components' edges, in the page's pixels: enough to see where they end. */
export const BOARD_PAGE_EDGE = 32;
/** How much of a grid's second row stays in view under a first row shown alone. */
const GRID_PEEK = 40;
/** A band that would leave out less than this share of the page is not worth a crop: the whole page shows. */
const CROP_WORTH = 0.08;

/**
 * The band of the page every frame shows, or null for the whole width: before any frame has measured, or when the
 * components fill (nearly) all of it. Round the frames measured so far: a frame scrolled out of view may not measure
 * until it is scrolled to (Chromium holds back a page out of sight), and widens the band then if its component reaches
 * further.
 */
export function studioBoardCrop(viewport: number, boxes: ReadonlyArray<StudioBoardBox | undefined>): { x: number; width: number } | null {
  const known = boxes.filter((b): b is StudioBoardBox => !!b && b.width > 0);
  if (!known.length) return null;
  const start = Math.max(0, Math.floor(Math.min(...known.map((b) => b.x)) - BOARD_PAGE_EDGE));
  const end = Math.min(viewport, Math.ceil(Math.max(...known.map((b) => b.x + b.width)) + BOARD_PAGE_EDGE));
  if (end - start <= 0 || end - start > viewport * (1 - CROP_WORTH)) return null;
  return { x: start, width: end - start };
}

export interface StudioBoardFitInput {
  /** The board's width for frames, inside its padding. */
  width: number;
  /** The board's height for frames at rest, inside its padding and clear of the zoom bar. */
  height: number;
  /** The width of the band each frame shows, in the page's pixels (the crop's, or the editor's width). */
  page: number;
  /** Each frame's component height in the page's pixels, in board order; null while it is unmeasured. */
  heights: ReadonlyArray<number | null>;
  /** The least scale a frame is drawn at, so its words stay readable. */
  least: number;
  /** The gap between frames. */
  gap: number;
  /** The room over each frame for its name (rows), 0 in a grid. */
  label: number;
  /**
   * A grid's number of columns, the room its column names take over the first row, its row names' width, and the gap
   * between its rows (room for the On canvas badge over a frame); unset for rows.
   */
  grid?: { columns: number; head: number; rowHead: number; rowGap: number };
}

export interface StudioBoardFitResult {
  columns: number;
  scale: number;
  /** How many frames show whole in the board's room at this scale (0 while any is unmeasured). */
  whole: number;
}

/**
 * The arrangement at Fit. In rows: of every count of frames to a row that keeps them at `least` or larger, the one
 * showing the most frames whole in the room, then the largest scale (all of them, shrunk to fit the room when that
 * stays readable). In a grid, its columns are its own: the most of its rows that fit whole at `least` or larger, as
 * large as they fit (the rest scroll under its names). Never over 100%. A frame not measured yet counts as tall as the
 * tallest measured in its column (a grid's) or on the board; with none measured, only the width decides, as many to a
 * row as stay readable.
 */
export function studioBoardFit(o: StudioBoardFitInput): StudioBoardFitResult {
  const n = o.heights.length;
  const heights = guessed(o.heights, o.grid?.columns ?? 1);
  const leastScale = Math.min(1, o.least);
  if (o.grid) {
    const { columns, head, rowHead, rowGap } = o.grid;
    const across = o.width - rowHead - o.gap;
    const wide = Math.min(1, Math.max(leastScale, (across - o.gap * (columns - 1)) / columns / o.page));
    if (!heights || !n) return { columns, scale: wide, whole: 0 };
    const rows = rowsOf(heights, columns);
    const room = o.height - head;
    // All the rows when they fit readably, else as many as do, each fewer as large as it fits. One row alone leaves the
    // next one's top in view (when that stays readable), so the grid never looks like a single row.
    let scale = leastScale;
    for (let k = rows.length; k >= 1; k--) {
      const peeked = k === 1 && rows.length > 1 ? scaleToFit(rows.slice(0, 1), room - rowGap - GRID_PEEK, 0, rowGap) : 0;
      const fits = peeked >= leastScale ? peeked : scaleToFit(rows.slice(0, k), room, 0, rowGap);
      if (fits >= leastScale) {
        scale = Math.min(wide, fits);
        break;
      }
    }
    return { columns, scale, whole: wholeAt(heights, columns, scale, room, 0, rowGap, across, o.page) };
  }
  const most = Math.max(1, Math.min(n, Math.floor((o.width + o.gap) / (o.page * leastScale + o.gap))));
  const wideAt = (c: number) => Math.min(1, (o.width - o.gap * (c - 1)) / c / o.page);
  if (!heights || !n) return { columns: most, scale: Math.max(leastScale, wideAt(most)), whole: 0 };
  let best: StudioBoardFitResult | null = null;
  for (let c = 1; c <= most; c++) {
    const rows = rowsOf(heights, c);
    const wide = wideAt(c);
    const fits = scaleToFit(rows, o.height, o.label, o.gap);
    // Shrunk to show every frame whole, never under the readable least: a component too tall for that still shows as
    // much of itself as stays readable, not only its top at a larger size.
    const scale = Math.max(leastScale, Math.min(wide, fits));
    const whole = wholeAt(heights, c, scale, o.height, o.label, o.gap, o.width, o.page);
    // Equally many whole: with all of them whole, the largest; with some not, the most side by side (a component too
    // tall to show whole is still compared across a row, not shown alone at full size), then the largest.
    const better =
      !best ||
      whole > best.whole ||
      (whole === best.whole && (whole < n && c !== best.columns ? c > best.columns : scale > best.scale + 0.001));
    if (better) best = { columns: c, scale, whole };
  }
  return best!;
}

/**
 * Each frame's height, one not measured yet taken as the tallest measured in its column of `columns` (or anywhere,
 * with none in its column); null with none measured.
 */
function guessed(heights: ReadonlyArray<number | null>, columns: number): number[] | null {
  const known = heights.filter((h): h is number => h !== null);
  if (!known.length) return null;
  const tallest = Math.max(...known);
  return heights.map((h, i) => {
    if (h !== null) return h;
    const column = heights.filter((c, j): c is number => c !== null && j % columns === i % columns);
    return column.length ? Math.max(...column) : tallest;
  });
}

/** The tallest component of each row of `columns` frames. */
function rowsOf(heights: number[], columns: number): number[] {
  const rows: number[] = [];
  for (let i = 0; i < heights.length; i += columns) rows.push(Math.max(...heights.slice(i, i + columns)));
  return rows;
}

/**
 * The scale at which every row, each under its label, fits `room` (Infinity with nothing to fit). A pixel a row is
 * kept for its height, which a frame rounds up to the whole pixel (IsolatedFrame), so the rows never overflow it by
 * their rounding and bring a scrollbar for nothing.
 */
function scaleToFit(rows: number[], room: number, label: number, gap: number): number {
  const tall = rows.reduce((t, h) => t + h, 0);
  if (!(tall > 0)) return Infinity;
  return (room - rows.length * (label + 1) - gap * (rows.length - 1)) / tall;
}

/**
 * How many frames show whole: each one whose foot is above the room's (a shorter one in a row that runs past it counts),
 * in the columns that fit `width`, each row starting under the tallest of the one before.
 */
function wholeAt(
  heights: number[],
  columns: number,
  scale: number,
  room: number,
  label: number,
  gap: number,
  width: number,
  page: number
): number {
  const card = page * scale;
  const across = Math.max(1, Math.min(columns, Math.floor((width + gap + 0.5) / (card + gap))));
  let top = 0;
  let whole = 0;
  for (let i = 0; i < heights.length; i += columns) {
    const row = heights.slice(i, i + columns).map((h) => label + Math.ceil(h * scale));
    if (top >= room) break;
    whole += row.slice(0, across).filter((h) => top + h <= room).length;
    top += Math.max(...row) + gap;
  }
  return whole;
}
