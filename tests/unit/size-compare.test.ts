/**
 * Compare sizes (#5380): which sizes the pane shows and how it lays them out, where the canvas is as its frame reports
 * it, the address the pane's frames follow, and when the pane can show at all.
 */
import { describe, expect, it } from 'vitest';
import {
  COMPARE_GAP,
  COMPARE_GRID_MIN_SCALE,
  COMPARE_GRID_PANE,
  COMPARE_LABEL,
  COMPARE_MAX_PANE,
  COMPARE_MIN_PAGE,
  COMPARE_MIN_PANE,
  COMPARE_STACK_STRETCH,
  COMPARE_USEFUL_PANE,
  canvasArrival,
  canvasNeed,
  compareGridPaneCap,
  compareLayout,
  comparePaneRoom,
  comparePaneWidth,
  compareTarget,
  panelsWindow,
  sizeCompareAllowed,
  sizeCompareShown,
  sizeOnCanvas
} from '../../src/renderer/src/lib/size-compare';
import { CANVAS_MIN, compactSidePanels } from '../../src/renderer/src/lib/layout';

const byName = (cards: ReturnType<typeof compareLayout>['cards']) => Object.fromEntries(cards.map((c) => [c.size, c]));

describe('the pane’s arrangement (#5875)', () => {
  it('shows Desktop, Tablet and Phone at their own widths, widest first, in either arrangement', () => {
    for (const width of [300, 700]) {
      const { cards } = compareLayout(width, 900);
      expect(cards.map((c) => [c.size, c.name, c.width])).toEqual([
        ['desktop', 'Desktop', 1280],
        ['tablet', 'Tablet', 834],
        ['phone', 'Phone', 390]
      ]);
    }
  });

  it('draws all three at one scale in a grid, Desktop over Tablet and Phone side by side, where the pane has room', () => {
    const layout = compareLayout(624, 2000);
    expect(layout.arrangement).toBe('grid');
    expect(layout.sameScale).toBe(true);
    const { desktop, tablet, phone } = byName(layout.cards);
    expect(new Set([desktop.scale, tablet.scale, phone.scale]).size).toBe(1);
    expect(desktop.scale).toBeCloseTo(624 / 1280);
    // Tablet and Phone share the second row, side by side, no wider than Desktop.
    expect(tablet.y).toBe(phone.y);
    expect(tablet.y).toBe(COMPARE_LABEL + desktop.shownHeight + COMPARE_GAP);
    expect(phone.x).toBe(tablet.shownWidth + COMPARE_GAP);
    expect(phone.x + phone.shownWidth).toBeLessThanOrEqual(desktop.shownWidth);
    for (const c of layout.cards) expect(c.collapsed).toBe(false);
  });

  it('keeps the grid’s scale no larger than shows each row’s page in the pane’s height, and never below its least', () => {
    const short = compareLayout(624, 760);
    expect(short.arrangement).toBe('grid');
    const { desktop } = byName(short.cards);
    expect(desktop.scale).toBeLessThan(624 / 1280);
    expect(desktop.scale).toBeGreaterThanOrEqual(COMPARE_GRID_MIN_SCALE);
    expect(short.width).toBe(desktop.shownWidth);
    // Desktop's row shows about a first screen of its page, the second row more of theirs.
    expect(desktop.pageHeight).toBeGreaterThanOrEqual(700);
    expect(byName(short.cards).phone.pageHeight).toBeGreaterThan(desktop.pageHeight);
    // However short the pane, the grid stays at its least scale rather than stacking.
    expect(compareLayout(470, 300).cards[0].scale).toBe(COMPARE_GRID_MIN_SCALE);
  });

  it('stacks where the shared scale would be too small to read, the size on the canvas as its line alone', () => {
    const layout = compareLayout(350, 900, 'tablet');
    expect(layout.arrangement).toBe('stack');
    const { desktop, tablet, phone } = byName(layout.cards);
    expect(tablet.collapsed).toBe(true);
    expect(tablet.shownHeight).toBe(0);
    expect(desktop.collapsed || phone.collapsed).toBe(false);
    expect(phone.y).toBe(tablet.y + COMPARE_LABEL + COMPARE_GAP);
    // A narrower size is drawn larger to be read, but never more than the stretch, nor above the grid's own scale.
    expect(desktop.scale).toBeCloseTo(350 / 1280);
    expect(phone.scale).toBeGreaterThan(desktop.scale);
    expect(phone.scale).toBeLessThanOrEqual(desktop.scale * COMPARE_STACK_STRETCH + 1e-9);
    expect(phone.scale).toBeLessThanOrEqual(COMPARE_GRID_MIN_SCALE);
    expect(layout.sameScale).toBe(false);
  });

  it('keeps a size’s scale as another goes onto the canvas, so long as Desktop is pictured', () => {
    const phoneWith = (onCanvas: 'tablet' | null) => byName(compareLayout(260, 2000, onCanvas).cards).phone.scale;
    expect(phoneWith('tablet')).toBe(phoneWith(null));
  });

  it('draws Tablet and Phone at one scale beside a Desktop canvas, the grid’s where the pane allows', () => {
    const layout = compareLayout(301, 900, 'desktop');
    const { desktop, tablet, phone } = byName(layout.cards);
    expect(desktop.collapsed).toBe(true);
    expect(tablet.scale).toBe(phone.scale);
    expect(tablet.scale).toBeCloseTo(COMPARE_GRID_MIN_SCALE);
    expect(layout.sameScale).toBe(true);
  });

  it('keeps a page tall enough to read in a short pane, which then scrolls', () => {
    for (const c of compareLayout(300, 200, 'phone').cards)
      if (!c.collapsed) expect(c.shownHeight).toBeGreaterThanOrEqual(COMPARE_MIN_PAGE);
  });

  it('lays out sizes with a scale and a page height before the pane is measured', () => {
    for (const c of compareLayout(0, 0).cards) {
      expect(c.scale).toBeGreaterThan(0);
      expect(c.scale).toBeLessThanOrEqual(1);
      expect(Number.isFinite(c.pageHeight)).toBe(true);
    }
  });

  it('names the size the canvas shows only at one of the pane’s widths', () => {
    expect(sizeOnCanvas(834)).toBe('tablet');
    expect(sizeOnCanvas(1440)).toBeNull();
  });
});

describe('the pane’s width beside the canvas (#5875)', () => {
  it('wants a little over a quarter of the room between the rails, from 240 to 480px', () => {
    expect(comparePaneWidth(1500)).toBe(420);
    expect(comparePaneWidth(2400)).toBe(480);
    expect(comparePaneWidth(600)).toBe(240);
    expect(comparePaneWidth(-10)).toBe(240);
  });

  it('knows what the canvas needs to show its page whole: actual size at Fit, its zoom otherwise, never under its least', () => {
    expect(canvasNeed(390, 'fit')).toBe(Math.max(CANVAS_MIN, 390 + 56));
    expect(canvasNeed(1280, 0.5)).toBe(640 + 56);
    expect(canvasNeed(320, 'fit')).toBe(CANVAS_MIN);
  });

  it('leaves the canvas its minimum where it can, the rest the pane’s, and only then takes its least width from the canvas', () => {
    // A canvas that needs no more than its minimum gives the pane the rest, more than it wanted.
    expect(comparePaneRoom(300, 300 + CANVAS_MIN + 20)).toBe(320);
    expect(comparePaneRoom(300, 250 + CANVAS_MIN)).toBe(250);
    expect(comparePaneRoom(300, CANVAS_MIN + 20)).toBe(COMPARE_MIN_PANE);
    expect(comparePaneRoom(300, 200)).toBe(100);
  });

  it('takes the room a canvas does not need, up to its most', () => {
    // A Phone at actual size in a wide centre: the pasteboard's spare goes to the pane.
    expect(comparePaneRoom(420, 1100, canvasNeed(390, 'fit'))).toBe(1100 - 446);
    expect(comparePaneRoom(420, 2000, canvasNeed(390, 'fit'))).toBe(COMPARE_MAX_PANE);
  });

  it('widens to the grid when the canvas keeps a useful width, and keeps it as sizes go onto the canvas', () => {
    expect(COMPARE_GRID_PANE).toBe(487);
    for (const need of [canvasNeed(834, 'fit'), canvasNeed(1280, 'fit')]) expect(comparePaneRoom(455, 1100, need)).toBe(COMPARE_GRID_PANE);
    // Too little centre for the grid and a useful canvas: what was wanted.
    expect(comparePaneRoom(400, 900, canvasNeed(834, 'fit'))).toBe(400);
  });

  it('gives up a few pixels to keep the page being edited at actual size, unless the grid fits', () => {
    // 1100 window, Phone on the canvas: 704 centre, the canvas needs 446.
    expect(comparePaneRoom(264, 704, canvasNeed(390, 'fit'))).toBe(704 - 446);
  });

  it('with Desktop on the canvas and the sizes stacked, takes only what draws the Tablet at the grid’s scale', () => {
    const pane = comparePaneRoom(376, 844, canvasNeed(1280, 'fit'), 'desktop');
    expect(pane).toBeLessThan(376);
    expect(compareLayout(pane - 26, 900, 'desktop').cards[1].scale).toBeCloseTo(COMPARE_GRID_MIN_SCALE, 2);
  });

  it('caps the grid’s pane at the width its height can use', () => {
    expect(compareGridPaneCap(4000)).toBeGreaterThan(compareGridPaneCap(780));
    expect(compareGridPaneCap(200)).toBe(COMPARE_GRID_PANE);
  });

  it('counts toward the one-panel rule while it shows (#2153)', () => {
    expect(panelsWindow(1300, false)).toBe(1300);
    expect(panelsWindow(1300, true)).toBe(1300 - COMPARE_USEFUL_PANE);
    expect(compactSidePanels(panelsWindow(1300, false))).toBe(false);
    expect(compactSidePanels(panelsWindow(1300, true))).toBe(true);
    expect(compactSidePanels(panelsWindow(1440, true))).toBe(false);
  });
});

describe('where the canvas is, and what the pane shows', () => {
  const URL = 'http://127.0.0.1:5173';

  it('notes where the canvas’s frame arrived, once per page, opening and server', () => {
    const first = canvasArrival(null, 'w1', URL, '/about/');
    expect(first).toEqual({ opening: 'w1', url: URL, path: '/about/', error: false });
    // The same page reported again: the same object, so the store is not written.
    expect(canvasArrival(first, 'w1', URL, '/about/')).toBe(first);
    expect(canvasArrival(first, 'w1', URL, '/')).toEqual({ opening: 'w1', url: URL, path: '/', error: false });
    expect(canvasArrival(first, 'w2', URL, '/about/')).toEqual({ opening: 'w2', url: URL, path: '/about/', error: false });
    expect(canvasArrival(first, 'w1', 'http://127.0.0.1:5174', '/about/')?.url).toBe('http://127.0.0.1:5174');
  });

  it('keeps the address as the browser has it, with its query, which a loader can read', () => {
    const at = canvasArrival(null, 'w1', URL, '/search/', '/search/?q=chairs');
    expect(at?.path).toBe('/search/?q=chairs');
    expect(canvasArrival(at, 'w1', URL, '/search/', '/search/?q=chairs')).toBe(at);
    expect(canvasArrival(at, 'w1', URL, '/search/', '/search/?q=tables')?.path).toBe('/search/?q=tables');
    expect(compareTarget(at, 'w1', URL)?.src).toBe(`${URL}/search/?q=chairs`);
    // Encoded as it was, not as the readable path spells it: `%2F` in a segment is no slash.
    expect(canvasArrival(null, 'w1', URL, '/item/%2F/', '/item/%252F/')?.path).toBe('/item/%252F/');
    // No address, or none of the site: the path alone.
    for (const address of [undefined, '', '?q=x', 'search/', '//elsewhere.test/', 7])
      expect(canvasArrival(null, 'w1', URL, '/search/', address)?.path).toBe('/search/');
  });

  it('notes a page that answered an error, and the same page again once it works, to load it again', () => {
    const broken = canvasArrival(null, 'w1', URL, '/new/', undefined, true);
    expect(broken?.error).toBe(true);
    expect(canvasArrival(broken, 'w1', URL, '/new/', undefined, true)).toBe(broken);
    const working = canvasArrival(broken, 'w1', URL, '/new/');
    expect(working).toEqual({ opening: 'w1', url: URL, path: '/new/', error: false });
    expect(compareTarget(working, 'w1', URL)?.key).not.toBe(compareTarget(broken, 'w1', URL)?.key);
    expect(compareTarget(working, 'w1', URL)?.src).toBe(compareTarget(broken, 'w1', URL)?.src);
  });

  it('notes nothing without an opening, a server or an address of the site', () => {
    const was = canvasArrival(null, 'w1', URL, '/');
    expect(canvasArrival(was, null, URL, '/about/')).toBe(was);
    expect(canvasArrival(was, 'w1', null, '/about/')).toBe(was);
    expect(canvasArrival(was, 'w1', URL, 'about')).toBe(was);
    expect(canvasArrival(was, 'w1', URL, '//elsewhere.test/')).toBe(was);
    expect(canvasArrival(null, 'w1', URL, 'undefined')).toBeNull();
  });

  it('follows the canvas’s page only in this opening, on the server running now', () => {
    const at = { opening: 'w1', url: URL, path: '/about/', error: false };
    const target = compareTarget(at, 'w1', URL);
    expect(target).toMatchObject({ src: `${URL}/about/`, url: URL, opening: 'w1' });
    // Another project open, or the server restarted on another address: no page until the canvas arrives there.
    expect(compareTarget(at, 'w2', URL)).toBeNull();
    expect(compareTarget(at, 'w1', 'http://127.0.0.1:5174')).toBeNull();
    expect(compareTarget(at, 'w1', null)).toBeNull();
    expect(compareTarget(null, 'w1', URL)).toBeNull();
    // A new page, or a live session's host asking for a reload, is a new load; the same page again is not.
    expect(compareTarget({ ...at, path: '/' }, 'w1', URL)!.key).not.toBe(target!.key);
    expect(compareTarget(at, 'w1', URL, 1)!.key).not.toBe(target!.key);
    expect(compareTarget({ ...at }, 'w1', URL)!.key).toBe(target!.key);
  });
});

describe('when the pane shows', () => {
  const base = {
    screen: 'editor',
    leaving: false,
    snapshot: { workspaceKey: 'w1' },
    workspace: null,
    postView: 'write' as const,
    mode: 'edit' as const,
    post: null,
    assetsExpanded: null,
    leftTab: 'pages',
    designVariations: null,
    conversation: null,
    definitionMode: null,
    componentPreview: null,
    compareSizes: true
  };

  it('shows beside the site’s pages in Edit and Preview, once asked for', () => {
    expect(sizeCompareShown(base)).toBe(true);
    expect(sizeCompareShown({ ...base, mode: 'preview' })).toBe(true);
    expect(sizeCompareShown({ ...base, compareSizes: false })).toBe(false);
    // The pane can still be asked for while it is off.
    const off = { ...base, compareSizes: false };
    expect(sizeCompareAllowed(off)).toBe(true);
  });

  it('gives way to whatever covers the canvas or replaces its page, and to no project', () => {
    expect(sizeCompareShown({ ...base, screen: 'welcome' })).toBe(false);
    expect(sizeCompareShown({ ...base, leaving: true })).toBe(false);
    expect(sizeCompareShown({ ...base, snapshot: null })).toBe(false);
    expect(sizeCompareShown({ ...base, workspace: 'seo' })).toBe(false);
    expect(sizeCompareShown({ ...base, workspace: 'site' })).toBe(false);
    expect(sizeCompareShown({ ...base, definitionMode: { studio: { definitionId: 'c1' } } })).toBe(false);
    expect(sizeCompareShown({ ...base, leftTab: 'components', componentPreview: { opening: 'w1' } })).toBe(false);
    // A component opened in another opening, or with Components closed, is not over this canvas.
    expect(sizeCompareShown({ ...base, leftTab: 'pages', componentPreview: { opening: 'w1' } })).toBe(true);
    expect(sizeCompareShown({ ...base, leftTab: 'components', componentPreview: { opening: 'w0' } })).toBe(true);
    // A component's definition edited on the page (not in Component Studio) keeps the page on the canvas.
    expect(sizeCompareShown({ ...base, definitionMode: {} })).toBe(true);
  });
});
