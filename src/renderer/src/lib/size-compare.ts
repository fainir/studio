/**
 * Compare sizes (#5380): the page on the canvas shown at the other screen sizes beside it, each in a passive frame of
 * its own, so a change that works at one width and breaks at another shows at once, without switching the canvas back
 * and forth. Plain functions over widths and room, so the pane, its tests and the toolbar ask the same questions.
 *
 * The frames are measuring frames (MEASURING_SESSION_PREFIX): the canvas's frame stays the only one that selects,
 * edits, keeps the history and speaks to the editor. Each shows the canvas's page as saved, kept up to date by the
 * preview server's own updates, as visitors see it.
 */
import { VIEWPORT_PRESETS, VIEWPORT_PRESET_NAMES } from '@shared/styles';
import { pageCanvasCovered } from './asset-view';
import { designVariationsShown } from './design-variations';
import { CANVAS_MIN, compactSidePanels } from './layout';

/** The sizes the pane can show, widest first. */
export const COMPARE_SIZES = ['desktop', 'tablet', 'phone'] as const;
export type CompareSize = (typeof COMPARE_SIZES)[number];

/** The room between the pane's cards, across and down, and the height of each card's line above its page. */
export const COMPARE_GAP = 12;
export const COMPARE_LABEL = 32;
/** The least height a card's page is drawn at, however many cards share a short pane. */
export const COMPARE_MIN_PAGE = 120;
/** How long a run of page changes settles before the frames follow the last one, so only that one loads. */
export const COMPARE_SETTLE_MS = 200;
/**
 * The least scale the sizes share side by side: below it the Phone beside the Tablet is too small to read, and the
 * sizes stack instead.
 */
export const COMPARE_GRID_MIN_SCALE = 0.36;
/**
 * Stacked, a narrower size is drawn at most this many times Desktop's scale, and never above the grid's own least
 * scale (COMPARE_GRID_MIN_SCALE): large enough in a compact pane to read its words, never so large in a wider one that
 * its heading or its button looks more important than Desktop's when it is not, nor larger than the grid draws it.
 */
export const COMPARE_STACK_STRETCH = 1.4;
/**
 * Stacked, the height of page each size should show (about a first screen): a narrow size stretched past Desktop's
 * scale only as far as its share of the height still shows this much of its page.
 */
const STACK_FOLD: Record<CompareSize, number> = { desktop: 700, tablet: 720, phone: 780 };
/** Stacked, the share of the height each size takes: a narrow page is tall for its width, so it gets more. */
const STACK_WEIGHT: Record<CompareSize, number> = { desktop: 1, tablet: 1.35, phone: 1.5 };
/**
 * In the grid, the page height Desktop's row shows (a first screen with its actions) and the Tablet and Phone's row
 * below it (taller: their columns stack): the shared scale is no larger than draws both in the pane's height, and the
 * rows split the height in that proportion, never Desktop's above GRID_DESKTOP_SHARE.
 */
const GRID_DESKTOP_PAGE = 760;
const GRID_LOW_PAGE = 940;
const GRID_DESKTOP_SHARE = 0.48;
/**
 * The pane's own width around its sizes: its padding either side (SizeCompare.css .size-compare-body) and its edge
 * against the canvas (.size-compare's border), with a pixel's rounding to spare.
 */
export const COMPARE_PADDING = 12;
const COMPARE_CHROME = 2 * COMPARE_PADDING + 1 + 1;
/** The pane width a size `width` wide is drawn in at `scale`, its chrome included. */
const paneFor = (width: number, scale: number) => Math.ceil(width * scale) + COMPARE_CHROME;
/** The pane width that holds sizes standing `width` wide together, its chrome included (a grid held back by height). */
export const comparePaneFor = (width: number): number => Math.ceil(width) + COMPARE_CHROME;
/**
 * The widest pane worth drawing the grid in, for sizes `height` tall together: past it the grid is held back by the
 * height (compareLayout), and what is left over goes back to the canvas rather than to empty pane.
 */
export function compareGridPaneCap(height: number): number {
  const under = Math.max(2 * COMPARE_MIN_PAGE, Math.floor(height) - 2 * COMPARE_LABEL - COMPARE_GAP);
  const scale = Math.min(1, Math.max(COMPARE_GRID_MIN_SCALE, under / (GRID_DESKTOP_PAGE + GRID_LOW_PAGE)));
  return comparePaneFor(VIEWPORT_PRESETS.desktop * scale);
}
/** The least pane width that draws the sizes in a grid (COMPARE_GRID_MIN_SCALE), its chrome included. */
export const COMPARE_GRID_PANE = paneFor(
  Math.max(VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.tablet + VIEWPORT_PRESETS.phone + COMPARE_GAP / COMPARE_GRID_MIN_SCALE),
  COMPARE_GRID_MIN_SCALE
);

/**
 * The sizes shown beside the canvas: Desktop, Tablet and Phone, but for the one the canvas itself shows at exactly
 * that width (the canvas is that size's preview). At Wide desktop or a width of the author's own, all three.
 */
export function comparedSizes(canvasWidth: number): CompareSize[] {
  return COMPARE_SIZES.filter((size) => VIEWPORT_PRESETS[size] !== canvasWidth);
}

/** The size the canvas shows, when it shows one of the pane's sizes at exactly its width. */
export const sizeOnCanvas = (canvasWidth: number): CompareSize | null =>
  COMPARE_SIZES.find((size) => VIEWPORT_PRESETS[size] === canvasWidth) ?? null;

/** One card of the pane: its size, where it sits, the width the page is laid out at and the scale it is drawn at. */
export interface CompareCard {
  size: CompareSize;
  name: string;
  /** The width the page is laid out at: the size's own. */
  width: number;
  /** The scale it is drawn at; never above actual size. */
  scale: number;
  /** The frame's own height, in the page's pixels: the card's share of the pane, at that scale. */
  pageHeight: number;
  /** How wide and tall the page is drawn, in the editor's pixels (0 tall for a card drawn as its line alone). */
  shownWidth: number;
  shownHeight: number;
  /** Where the card (its line, then its page) sits in the pane, from its top left, and how wide its line is. */
  x: number;
  y: number;
  lineWidth: number;
  /** The size the canvas shows, drawn as its line alone: the canvas is its picture (stacked only). */
  collapsed: boolean;
}

/** The pane's cards, how they are arranged, and how tall they stand together. */
export interface CompareArrangement {
  /**
   * `grid`: every size at one scale, Desktop across the top and the Tablet and Phone side by side under it, so a
   * heading, a picture or a button can be followed from one to the next and compared truly. `stack`: one under
   * another, where the pane is too narrow for that, each fitted to the width but a narrow one never more than
   * COMPARE_STACK_STRETCH times the widest one's scale.
   */
  arrangement: 'grid' | 'stack';
  cards: CompareCard[];
  /** Whether the sizes are drawn at one scale. */
  sameScale: boolean;
  /** How tall and wide the sizes stand together (a grid held back by the pane's height is narrower than the pane). */
  height: number;
  width: number;
}

const card = (
  size: CompareSize,
  scale: number,
  shownHeight: number,
  x: number,
  y: number,
  lineWidth: number,
  collapsed = false
): CompareCard => {
  const width = VIEWPORT_PRESETS[size];
  const h = collapsed ? 0 : Math.max(0, Math.floor(shownHeight));
  return {
    size,
    name: VIEWPORT_PRESET_NAMES[size],
    width,
    scale,
    pageHeight: Math.ceil(h / scale),
    shownWidth: Math.floor(width * scale),
    shownHeight: h,
    x,
    y,
    lineWidth: Math.floor(lineWidth),
    collapsed
  };
};

/**
 * The pane's cards laid out in its room (`width` by `height`, inside its padding), with `onCanvas` the size the canvas
 * shows at its width, if it shows one. Where the room gives all three a readable common scale (COMPARE_GRID_MIN_SCALE),
 * they share it in a grid: Desktop across the top, Tablet and Phone side by side under it (834 + 390 is about 1280, so
 * the second row is as wide as the first), and the size on the canvas stays in its place, a whole view of it beside the
 * canvas's close one. Otherwise they stack, and the size on the canvas is its line alone, so the other two get its room.
 */
export function compareLayout(width: number, height: number, onCanvas: CompareSize | null = null): CompareArrangement {
  const desktop = VIEWPORT_PRESETS.desktop;
  // Not yet measured: laid out as if the pane were Desktop's width, so every scale is a number.
  const W = Math.floor(width) > 0 ? Math.floor(width) : desktop;
  const H = Math.max(0, Math.floor(height));
  const pair = VIEWPORT_PRESETS.tablet + VIEWPORT_PRESETS.phone;
  const across = Math.min(1, W / desktop, (W - COMPARE_GAP) / pair);
  if (across >= COMPARE_GRID_MIN_SCALE) {
    const under = Math.max(2 * COMPARE_MIN_PAGE, H - 2 * COMPARE_LABEL - COMPARE_GAP);
    // As wide as the pane allows, but no wider than lets both rows show their page height (never below the grid's
    // least): a wider grid would show more pixels of less of each page.
    const shared = H > 0 ? Math.min(across, Math.max(COMPARE_GRID_MIN_SCALE, under / (GRID_DESKTOP_PAGE + GRID_LOW_PAGE))) : across;
    const top = Math.max(COMPARE_MIN_PAGE, Math.min(Math.floor(under * GRID_DESKTOP_SHARE), Math.ceil(GRID_DESKTOP_PAGE * shared)));
    const low = Math.max(COMPARE_MIN_PAGE, under - top);
    const rowTwo = COMPARE_LABEL + top + COMPARE_GAP;
    const tabletWidth = Math.floor(VIEWPORT_PRESETS.tablet * shared);
    const phoneX = tabletWidth + COMPARE_GAP;
    const cards = [
      card('desktop', shared, top, 0, 0, Math.floor(desktop * shared)),
      card('tablet', shared, low, 0, rowTwo, tabletWidth),
      card('phone', shared, low, phoneX, rowTwo, Math.floor(VIEWPORT_PRESETS.phone * shared))
    ];
    return { arrangement: 'grid', cards, sameScale: true, height: rowTwo + COMPARE_LABEL + low, width: Math.floor(desktop * shared) };
  }
  // Stacked: Desktop's fitted scale is the reference whichever size the canvas shows, so a size keeps its scale as
  // another goes onto the canvas. A narrower size may be drawn larger, to read its words, but no more than
  // COMPARE_STACK_STRETCH times that, and only as far as its height still shows a first screen of its page.
  const pictured = COMPARE_SIZES.filter((size) => size !== onCanvas);
  // With Desktop on the canvas there is no Desktop picture to stretch from: the two pictured sizes share one scale,
  // the grid's least, or what the pane's width allows the Tablet.
  const desktopShown = onCanvas !== 'desktop';
  const base = desktopShown ? Math.min(1, W / desktop) : Math.min(COMPARE_GRID_MIN_SCALE, W / VIEWPORT_PRESETS.tablet);
  const stretch = desktopShown ? COMPARE_STACK_STRETCH : 1;
  const lines = COMPARE_SIZES.length * COMPARE_LABEL + (COMPARE_SIZES.length - 1) * COMPARE_GAP;
  const room = Math.max(pictured.length * COMPARE_MIN_PAGE, H - lines);
  // The scale each would be drawn at by width alone; the height is shared in page pixels (STACK_WEIGHT of the page at
  // that scale), so a small Desktop is not given more of its page than the taller narrow sizes are of theirs.
  const nominal = Object.fromEntries(
    pictured.map((size) => [size, Math.min(1, W / VIEWPORT_PRESETS[size], base * stretch, Math.max(base, COMPARE_GRID_MIN_SCALE))])
  ) as Record<CompareSize, number>;
  const weight = pictured.reduce((sum, size) => sum + STACK_WEIGHT[size] * nominal[size], 0);
  const heights = Object.fromEntries(
    pictured.map((size) => [size, Math.max(COMPARE_MIN_PAGE, (room * STACK_WEIGHT[size] * nominal[size]) / weight)])
  ) as Record<CompareSize, number>;
  const scales = Object.fromEntries(
    pictured.map((size) => [size, Math.min(nominal[size], Math.max(base, heights[size] / STACK_FOLD[size]))])
  ) as Record<CompareSize, number>;
  let y = 0;
  const cards = COMPARE_SIZES.map((size) => {
    const collapsed = size === onCanvas;
    const shown = collapsed ? 0 : heights[size];
    const c = card(size, collapsed ? Math.min(1, W / VIEWPORT_PRESETS[size]) : scales[size], shown, 0, y, W, collapsed);
    y += COMPARE_LABEL + c.shownHeight + COMPARE_GAP;
    return c;
  });
  const sameScale = new Set(pictured.map((size) => scales[size].toFixed(3))).size === 1;
  return { arrangement: 'stack', cards, sameScale, height: Math.max(0, y - COMPARE_GAP), width: W };
}

/** Where the canvas's frame says it arrived, as the store keeps it (State.canvasAt). */
export interface CanvasArrival {
  opening: string;
  url: string;
  /** The address as the browser has it: encoded, with any query. */
  path: string;
  /** Whether the page answered an error there: the same address working later is a new arrival, loaded again. */
  error: boolean;
}

/** A site address: one path from the site's root, never another host's (`//host`). */
const siteAddress = (a: unknown): a is string => typeof a === 'string' && a.startsWith('/') && !a.startsWith('//');

/**
 * Where the canvas is after its frame says it arrived at `path` (the readable path it reports), or at `address` (the
 * address as the browser has it, encoded and with its query, sent when it says more: a loader can show something else
 * for a query), and whether the page answered an `error` there, on the preview server at `url`, in the opening
 * `opening`: the same object when nothing changed, so the store is not written for a page reported again. Nothing new
 * is noted without an opening, a server or an address of the site.
 */
export function canvasArrival(
  was: CanvasArrival | null,
  opening: string | null,
  url: string | null,
  path: string,
  address?: unknown,
  error = false
): CanvasArrival | null {
  if (!opening || !url || !siteAddress(path)) return was;
  const at = siteAddress(address) ? address : path;
  if (was && was.opening === opening && was.url === url && was.path === at && was.error === error) return was;
  return { opening, url, path: at, error };
}

/**
 * The address the pane's frames load: where the canvas last arrived, while that was in this opening on the preview
 * server running now; else none, and the pane shows no page rather than one of another project or server. `reload`
 * counts the reloads a live session's host asked for, so the same address loads again after one.
 */
export function compareTarget(
  at: CanvasArrival | null,
  opening: string | null,
  url: string | null,
  reload = 0
): { key: string; src: string; url: string; opening: string; error: boolean } | null {
  if (!at || !opening || !url || at.opening !== opening || at.url !== url) return null;
  const error = !!at.error;
  return { key: JSON.stringify([opening, url, at.path, error, reload]), src: url + at.path, url, opening, error };
}

/**
 * Whether the pane can show beside the canvas now: in the editor, with the canvas in view showing the site's pages
 * (or a post previewed), never under a workspace or Assets widened over it, Design Variations, Component Studio or a
 * theme component opened over it. The author's choice (State.compareSizes) stands meanwhile, and the pane comes back
 * with the canvas.
 */
export function sizeCompareAllowed(
  s: Parameters<typeof pageCanvasCovered>[0] &
    Parameters<typeof designVariationsShown>[0] & {
      screen: string;
      leaving?: unknown;
      definitionMode: { studio?: unknown } | null;
      componentPreview: { opening: string } | null;
    }
): boolean {
  if (s.screen !== 'editor' || s.leaving || !s.snapshot) return false;
  if (pageCanvasCovered(s) || designVariationsShown(s) || s.definitionMode?.studio) return false;
  // A theme component opened from the Components tab, over the canvas (lib/component-open componentPreviewShown).
  return !(s.componentPreview && s.leftTab === 'components' && s.componentPreview.opening === s.snapshot.workspaceKey);
}

/** Whether the pane shows: asked for, and allowed now. */
export const sizeCompareShown = (s: Parameters<typeof sizeCompareAllowed>[0] & { compareSizes: boolean }): boolean =>
  s.compareSizes && sizeCompareAllowed(s);

/**
 * How wide the pane would be with `room` pixels between the rails: a little over a quarter of it, from 240 to 480px.
 * The side panels give way to it first (Editor hands fitPanels the window less this), as to a narrower window.
 */
export function comparePaneWidth(room: number): number {
  const r = Math.max(0, Math.floor(room));
  return Math.max(240, Math.min(480, Math.round(r * 0.28)));
}

/** A canvas left with at least this beside a pane widened to draw the grid (COMPARE_GRID_PANE) gives it that room. */
const GRID_CANVAS = CANVAS_MIN + 100;
/** A pane this close to the canvas's spare room takes only that, so the canvas keeps its page at actual size. */
const SPARE_SLACK = 32;

/** The least the pane is drawn at, whatever the canvas is left with. */
export const COMPARE_MIN_PANE = 176;
/**
 * The pane's least useful width, which the side panels count when they decide whether both fit beside the canvas
 * (panelsWindow): a window without room for both, the pane and the canvas shows one panel at a time (#2153).
 */
export const COMPARE_USEFUL_PANE = 340;
/** The most the pane takes of a canvas that does not need it: past this the sizes are drawn larger than they gain from. */
export const COMPARE_MAX_PANE = 760;
/** The pasteboard's padding either side of the canvas's page (Canvas's Fit leaves it out of the page's width). */
const PASTEBOARD = 56;

/**
 * The width the canvas needs to show its page whole at its zoom: at Fit, the page at actual size (Fit never draws
 * larger), at a zoom of the author's own, at that zoom; with the pasteboard either side, and never under CANVAS_MIN.
 */
export function canvasNeed(viewport: number, zoom: number | 'fit'): number {
  const scale = zoom === 'fit' ? 1 : Math.max(0.01, zoom);
  return Math.max(CANVAS_MIN, Math.ceil(viewport * scale) + PASTEBOARD);
}

/**
 * How wide the pane is drawn beside a centre `centre` pixels wide, wanting `want`, beside a canvas that needs `need`
 * (canvasNeed) to show its page whole. A canvas with room to spare (a phone's width in a wide window) gives the pane
 * all of it, up to COMPARE_MAX_PANE, so the sizes are drawn large rather than the pasteboard. Otherwise the pane gets
 * what it wants while the canvas keeps CANVAS_MIN, never more than half the centre; past that, only the room left
 * over, never under COMPARE_MIN_PANE (the canvas gives that last bit, which panelsWindow keeps rare). A pane just
 * short of the grid widens to it where the canvas keeps GRID_CANVAS, and one just past the canvas's spare room keeps to
 * it (SPARE_SLACK), so the page being edited stays at actual size.
 */
export function comparePaneRoom(want: number, centre: number, need = CANVAS_MIN, onCanvas: CompareSize | null = null): number {
  const c = Math.max(0, Math.floor(centre));
  const spare = Math.min(COMPARE_MAX_PANE, c - Math.max(CANVAS_MIN, Math.ceil(need)));
  const fitted = Math.min(Math.floor(c / 2), Math.max(COMPARE_MIN_PANE, Math.min(want, c - CANVAS_MIN)));
  // A few pixels more for the pane are not worth drawing the page being edited below actual size.
  const gridFits = c - COMPARE_GRID_PANE >= GRID_CANVAS;
  if (!gridFits && spare >= COMPARE_MIN_PANE && spare < fitted && fitted - spare <= SPARE_SLACK) return spare;
  const pane = Math.max(fitted, spare);
  // Just short of the grid, with a useful canvas left beside it: the pane widens to draw the sizes at one scale, and
  // keeps the grid as other sizes go onto the canvas.
  if (pane < COMPARE_GRID_PANE && gridFits) return COMPARE_GRID_PANE;
  // Stacked with Desktop on the canvas, the pane needs only the width that draws the Tablet at the grid's scale (the
  // most the stack draws it at): the rest goes back to the canvas, so the page being edited is not drawn smaller than
  // its pictures.
  if (onCanvas === 'desktop' && pane < COMPARE_GRID_PANE)
    return Math.max(COMPARE_MIN_PANE, Math.min(pane, paneFor(VIEWPORT_PRESETS.tablet, COMPARE_GRID_MIN_SCALE)));
  return pane;
}

/**
 * The window's width as the side panels see it when they decide whether both fit (layout compactSidePanels): the
 * window, less COMPARE_USEFUL_PANE while the pane shows. A window too narrow for both panels, the pane and the canvas
 * shows one panel at a time, as at high View zoom (#2153): the sidebar gives way and comes back when the pane closes.
 */
export const panelsWindow = (width: number, compare: boolean): number => width - (compare ? COMPARE_USEFUL_PANE : 0);

/**
 * Whether the window shows one side panel at a time now (layout compactSidePanels), Compare sizes counted while it
 * shows in `s` (panelsWindow). Everything that asks whether both side panels fit asks this, so the pane is counted the
 * same way everywhere.
 */
export function panelsCompact(s: Parameters<typeof sizeCompareShown>[0]): boolean {
  // The renderer's window; the lib is also built without the DOM, so it is read off the global, as a test stubs it.
  const width = (globalThis as { window?: { innerWidth: number } }).window?.innerWidth;
  return width !== undefined && compactSidePanels(panelsWindow(width, sizeCompareShown(s)));
}
