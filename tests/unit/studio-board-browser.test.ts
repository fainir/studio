/**
 * Component Studio's board (#3465), in a real browser: a frame for each option of the axis, each its own isolated
 * preview at the editor's width; choosing one returns to editing it; and every preview the board was given is let go
 * of as it closes or the component changes, including one that arrives after it closed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { servicesGrid } from './fixtures/component-studio-designs';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://studio-board.test';
const PREVIEW = 'http://preview.studio-board.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { StudioBoard } from ${renderer('panels/StudioBoard')};`,
  `import { useStore } from ${renderer('store')};`,
  'const state = window.__project;',
  'const def = state.components[window.__defId];',
  'const home = state.site.homePageId;',
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', pageId: home, viewport: 1280, snapshot: { state, revision: 1, workspaceKey: 'w1', readOnly: null }, definitionMode: { definitionId: def.id, returnPageId: home, studio: { variants: { tone: 'o1' }, sample: 'defaults', board: 'tone' } } }));",
  // The look being styled: set once the studio is open, which lets go of any look styled before it.
  "flushSync(() => useStore.setState({ variantStyle: { definitionId: def.id, axis: 'tone', variant: 'o2' } }));",
  'const App = () => { const open = useStore((s) => !!s.definitionMode?.studio?.board); const d = useStore((s) => s.snapshot.state.components[def.id]); return open ? h(StudioBoard, { def: d, url: window.__preview, viewport: 1280 }) : null; };',
  "flushSync(() => createRoot(document.getElementById('root')).render(h('div', { style: { position: 'relative', width: '1200px', height: '700px' } }, h(App))));",
  'window.store = useStore;'
].join('\n');

/**
 * The preload bridge: each preview asked for waits until the test answers it (window.__answer), and each one let
 * go of is recorded (window.__released). Every other call answers nothing.
 */
const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: () => any('')
  });
  window.__asked = [];
  window.__released = [];
  window.__answer = (i, ok = true) => {
    const a = window.__asked[i];
    a.resolve(ok ? { ok: true, key: 'k' + i + 'aaaaaaaaaaaaaaaa', path: '/__siteorigin/component/k' + i + '/', definitionId: a.spec.definitionId } : { ok: false, message: 'It broke.' });
  };
  const project = new Proxy({}, {
    get: (_, key) =>
      key === 'prepareComponentPreview'
        ? (spec) => new Promise((resolve) => window.__asked.push({ spec, resolve }))
        : key === 'releaseComponentPreview'
          ? async (key) => void window.__released.push(key)
          : any('project.' + String(key))
  });
  window.builder = new Proxy({}, { get: (_, key) => (key === 'project' ? project : key === 'then' || typeof key === 'symbol' ? undefined : any(String(key))) });
`;

async function bundle(): Promise<string> {
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: Object.fromEntries(
        ['shared', 'engine', 'generator', 'pipeline', 'catalogue', 'agent', 'runtime'].map((n) => [`@${n}`, resolve('src', n)])
      )
    },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'studio-board',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('the board did not bundle');
  return chunk.code;
}

describe.skipIf(!browserInstalled)('Component Studio’s board of a variant axis (#3465)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let script: string;
  let page: Page;
  let errors: string[];
  const state = createStarterState('blank', 'Board', false);
  const def = servicesGrid();
  def.variantAxes = {
    tone: { label: 'Tone', default: 'o0', options: { o0: { label: 'Plain' }, o1: { label: 'Soft' }, o2: { label: 'Bold' } } },
    // A second variant, for the grid (#4534): at its default, it is left out of every request the rows make.
    size: { label: 'Size', default: 'md', options: { md: { label: 'Medium' }, lg: { label: 'Large' } } }
  };
  state.components[def.id] = def;
  const project = JSON.stringify(state).replace(/</g, '\\u003c');

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  afterEach(async () => {
    await page?.context().close();
    expect(errors).toEqual([]);
  });

  async function open() {
    page = await (await browser.newContext()).newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${PREVIEW}/**`, (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>preview</title><body>component</body>' })
    );
    await page.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${BRIDGE}window.__project = ${project}; window.__defId = ${JSON.stringify(def.id)}; window.__preview = ${JSON.stringify(PREVIEW)};</script><script src="/app.js"></script>`
          })
    );
    await page.goto(`${SITE}/`);
    await page.getByTestId('studio-board').waitFor();
  }

  const asked = () =>
    page.evaluate<Array<{ definitionId: string; variants?: Record<string, string> }>>('window.__asked.map((a) => a.spec)');
  const released = () => page.evaluate<string[]>('window.__released.slice().sort()');
  const answer = (i: number, ok = true) => page.evaluate(`window.__answer(${i}, ${ok})`);
  const frames = () => page.locator('[data-studio-board-option] iframe');
  /** Each board frame's address, width and whether it is a measuring frame, read in the page (no DOM types here). */
  const frameFacts = () =>
    page.evaluate<Array<[string, string, boolean]>>(
      `[...document.querySelectorAll('[data-studio-board-option] iframe')].map((el) => [el.getAttribute('src'), el.style.width, (el.getAttribute('name') ?? '').startsWith('so-measure-')])`
    );

  it('prepares a frame for each option at the editor’s width, and choosing one edits it with the board closed', async () => {
    await open();
    await expect.poll(async () => (await asked()).length).toBe(3);
    // Each option's own request, in the axis's order: the look styled on the axis gives way to each frame's option.
    expect(await asked()).toEqual([
      { definitionId: def.id },
      { definitionId: def.id, variants: { tone: 'o1' } },
      { definitionId: def.id, variants: { tone: 'o2' } }
    ]);
    for (const i of [0, 1, 2]) await answer(i);
    await expect.poll(() => frames().count()).toBe(3);
    expect(await frameFacts()).toEqual([
      [`${PREVIEW}/__siteorigin/component/k0/`, '1280px', true],
      [`${PREVIEW}/__siteorigin/component/k1/`, '1280px', true],
      [`${PREVIEW}/__siteorigin/component/k2/`, '1280px', true]
    ]);
    // The look being styled is what the canvas shows, so its frame is marked.
    expect(await page.locator('.studio-board-card.current').getAttribute('data-studio-board-option')).toBe('o2');
    expect(await page.getByTestId('studio-board-hidden').count()).toBe(0);
    await page.getByRole('button', { name: /^Show Plain on the canvas/ }).click();
    await page.getByTestId('studio-board').waitFor({ state: 'detached' });
    // The board remembers the axis it was showing, so Compare opens on it again (#5924).
    expect(await page.evaluate('[window.store.getState().definitionMode.studio, window.store.getState().variantStyle]')).toEqual([
      { variants: { tone: 'o0' }, sample: 'defaults', boardWas: 'tone' },
      null
    ]);
    // Every preview the board was given is let go of as it closes.
    await expect.poll(released).toEqual(['k0aaaaaaaaaaaaaaaa', 'k1aaaaaaaaaaaaaaaa', 'k2aaaaaaaaaaaaaaaa']);
  });

  it('lets go of a preview that arrives after the board closed, and says which option could not be prepared', async () => {
    await open();
    await expect.poll(async () => (await asked()).length).toBe(3);
    await answer(0);
    await answer(1, false);
    await page.locator('[data-studio-board-option="o1"] [role="alert"]').filter({ hasText: 'It broke.' }).waitFor();
    expect(await page.getByRole('alert').count()).toBe(1);
    await page.evaluate(
      'window.store.getState().definitionMode.studio.board && window.store.setState((s) => ({ definitionMode: { ...s.definitionMode, studio: { ...s.definitionMode.studio, board: undefined } } }))'
    );
    await page.getByTestId('studio-board').waitFor({ state: 'detached' });
    await expect.poll(released).toEqual(['k0aaaaaaaaaaaaaaaa']);
    // Prepared once the board had gone: never shown, let go of at once.
    await answer(2);
    await expect.poll(released).toEqual(['k0aaaaaaaaaaaaaaaa', 'k2aaaaaaaaaaaaaaaa']);
  });

  it('prepares each frame again after an edit, letting go of the one it replaces', async () => {
    await open();
    await expect.poll(async () => (await asked()).length).toBe(3);
    for (const i of [0, 1, 2]) await answer(i);
    await expect.poll(() => frames().count()).toBe(3);
    // The project changes: every frame asks again once the edit settles, and shows the new preview in a new frame.
    await page.evaluate('window.store.setState((s) => ({ snapshot: { ...s.snapshot, revision: 2 } }))');
    await expect.poll(async () => (await asked()).length).toBe(6);
    for (const i of [3, 4, 5]) await answer(i);
    await expect.poll(async () => (await frameFacts()).map(([src]) => src.split('/').at(-2))).toEqual(['k3', 'k4', 'k5']);
    await expect.poll(released).toEqual(['k0aaaaaaaaaaaaaaaa', 'k1aaaaaaaaaaaaaaaa', 'k2aaaaaaaaaaaaaaaa']);
  });

  /** Each board frame's transform, read in the page. */
  const transforms = () =>
    page.evaluate<string[]>(`[...document.querySelectorAll('[data-studio-board-option] iframe')].map((el) => el.style.transform)`);

  it('zooms the frames from its own bar, back to 100% and fitted again, without preparing them again or zooming the canvas (#4534)', async () => {
    await open();
    await expect.poll(async () => (await asked()).length).toBe(3);
    for (const i of [0, 1, 2]) await answer(i);
    await expect.poll(() => frames().count()).toBe(3);
    const zoombar = page.getByRole('toolbar', { name: 'Board zoom' });
    const fit = zoombar.getByRole('button', { name: 'Fit', exact: true });
    expect(await fit.getAttribute('aria-pressed')).toBe('true');
    const fitted = (await transforms())[0];
    expect(fitted).toMatch(/^scale\(0\.\d+\)$/);
    const level = zoombar.locator('[data-studio-board-zoom-level]');
    expect(await level.textContent()).toBe(`${Math.round(Number(fitted.slice(6, -1)) * 100)}%`);
    // Back to full size from the scale, then a step in past it. From the keyboard: this page has none of the board's
    // styles, so the bar is not floated clear of the frames.
    await level.press('Enter');
    await expect.poll(transforms).toEqual(['scale(1)', 'scale(1)', 'scale(1)']);
    expect(await level.textContent()).toBe('100%');
    expect(await fit.getAttribute('aria-pressed')).toBe('false');
    await zoombar.getByRole('button', { name: 'Zoom in' }).press('Enter');
    await expect.poll(transforms).toEqual(['scale(1.25)', 'scale(1.25)', 'scale(1.25)']);
    // Past the last level a step is unavailable, but keeps focus: nothing falls onto the page under the board.
    const zoomIn = zoombar.getByRole('button', { name: 'Zoom in' });
    await zoomIn.press('Enter');
    await expect.poll(transforms).toEqual(['scale(1.5)', 'scale(1.5)', 'scale(1.5)']);
    expect(await zoomIn.getAttribute('aria-disabled')).toBe('true');
    await zoomIn.press('Enter');
    expect(await page.evaluate('document.activeElement?.getAttribute("aria-label")')).toBe('Zoom in');
    expect((await transforms())[0]).toBe('scale(1.5)');
    for (let i = 0; i < 3; i++) await zoombar.getByRole('button', { name: 'Zoom out' }).press('Enter');
    await expect.poll(transforms).toEqual(['scale(0.75)', 'scale(0.75)', 'scale(0.75)']);
    await fit.press('Enter');
    await expect.poll(async () => (await transforms())[0]).toBe(fitted);
    // A scale is drawing, not a new request: the frames keep their previews, and the canvas its zoom.
    expect(await asked()).toHaveLength(3);
    expect(await released()).toEqual([]);
    expect(await page.evaluate('window.store.getState().zoom')).toBe('fit');
  });

  it('shows every frame on the backdrop chosen, letting go of the previews it replaces (#4534)', async () => {
    await open();
    await expect.poll(async () => (await asked()).length).toBe(3);
    for (const i of [0, 1, 2]) await answer(i);
    await expect.poll(() => frames().count()).toBe(3);
    const backdrop = page.getByLabel('Backdrop');
    // As the canvas shows it until one is chosen: with no page's surroundings, that is the site's own surface.
    expect(await backdrop.inputValue()).toBe('studio');
    expect(await backdrop.locator('option:checked').textContent()).toBe('Same as the canvas');
    await backdrop.selectOption('checker');
    await expect.poll(async () => (await asked()).length).toBe(6);
    const checker = (
      await page.evaluate<Array<{ surround?: { surface?: Record<string, string> } }>>('window.__asked.map((a) => a.spec)')
    ).slice(3);
    for (const spec of checker) expect(spec.surround?.surface?.['background-image']).toMatch(/conic-gradient/);
    for (const i of [3, 4, 5]) await answer(i);
    await expect.poll(released).toEqual(['k0aaaaaaaaaaaaaaaa', 'k1aaaaaaaaaaaaaaaa', 'k2aaaaaaaaaaaaaaaa']);
    // The canvas's own preview is not the board's: its view keeps no surroundings of the board's.
    expect(await page.evaluate('window.store.getState().definitionMode.studio.boardSurface')).toBe('checker');
    await backdrop.selectOption('site');
    await expect.poll(async () => (await asked()).length).toBe(9);
    expect((await asked()).slice(6).every((spec) => !('surround' in spec))).toBe(true);
  });

  it('compares two variants in a grid, a frame for each pair, and choosing one shows both on the canvas (#4534)', async () => {
    await open();
    await expect.poll(async () => (await asked()).length).toBe(3);
    await page.getByRole('radio', { name: 'Grid' }).click();
    await expect.poll(async () => (await asked()).length).toBe(9);
    expect((await asked()).slice(3).map((spec) => spec.variants ?? {})).toEqual([
      {},
      { size: 'lg' },
      { tone: 'o1' },
      { tone: 'o1', size: 'lg' },
      { tone: 'o2' },
      { tone: 'o2', size: 'lg' }
    ]);
    expect(await page.getByLabel('Across').inputValue()).toBe('size');
    // Every pair fits in the grid: nothing is counted as left out.
    expect(await page.getByTestId('studio-board-grid-hidden').count()).toBe(0);
    await page.getByRole('button', { name: /^Show Soft, Large on the canvas/ }).click();
    await page.getByTestId('studio-board').waitFor({ state: 'detached' });
    expect(await page.evaluate('window.store.getState().definitionMode.studio.variants')).toEqual({ tone: 'o1', size: 'lg' });
    // The look styled on Tone gives way to the option chosen there.
    expect(await page.evaluate('window.store.getState().variantStyle')).toBeNull();
  });

  it('keeps a grid’s frames readable at Fit on a narrow board, each cell named for the eye by its headers (#5237)', async () => {
    await open();
    // A board as narrow as one between the Layers and Inspector panels: every column squeezed across it would draw a
    // 1280 px frame at a sixth of its size.
    await page.evaluate(`document.querySelector('#root > div').style.width = '600px'`);
    await page.getByRole('radio', { name: 'Grid' }).click();
    await expect.poll(async () => (await asked()).length).toBe(9);
    for (const i of [3, 4, 5, 6, 7, 8]) await answer(i);
    const scales = () =>
      page.evaluate<number[]>(
        `[...document.querySelectorAll('[data-studio-board-option] iframe')].map((el) => Number(/scale\\(([\\d.]+)\\)/.exec(el.style.transform)?.[1] ?? 0))`
      );
    await expect.poll(async () => (await scales()).length).toBe(6);
    await expect.poll(async () => Math.min(...(await scales()))).toBeGreaterThanOrEqual(0.3);
    // The row's name is on its left and the column's over it: the cell's button shows neither again, and still says both.
    const cell = page.getByRole('button', { name: /^Show Soft, Large on the canvas/ });
    expect((await cell.textContent())?.trim()).toBe('');
    // The look styled on Tone is the one the canvas shows.
    expect(await page.getByRole('button', { name: /^Bold, Medium, on the canvas now/ }).textContent()).toBe('On canvas');
  });

  /**
   * The board's own styles, after the shared badge's (primitives.css), so its On canvas tab is measured at its real size
   * (#5924). Only that rule: the rest of the shared styles want the app's tokens and reset, which the board does not.
   */
  const boardStyles = async () => {
    const badge = /^ {2}\.badge \{[^}]*\}/m.exec(readFileSync(resolve('src/renderer/src/styles/primitives.css'), 'utf8'))?.[0];
    expect(badge).toContain('height: 20px');
    await page.addStyleTag({ content: `@layer primitives {${badge}}` });
    await page.addStyleTag({ path: resolve('src/renderer/src/panels/StudioBoard.css') });
  };

  it('pans a grid wider than the board under its names, which stay in view, and keeps the heading on one line (#5237)', async () => {
    await open();
    await boardStyles();
    await page.evaluate(`document.querySelector('#root > div').style.width = '600px'`);
    await page.getByRole('radio', { name: 'Grid' }).click();
    await expect.poll(async () => (await asked()).length).toBe(9);
    for (const i of [3, 4, 5, 6, 7, 8]) await answer(i);
    await expect.poll(() => frames().count()).toBe(6);
    /** Each of the board's parts, against the list's own box: its left, top, right and bottom. */
    const at = () =>
      page.evaluate<Record<string, { x: number; y: number; r: number; b: number }>>(`(() => {
        const list = document.querySelector('.studio-board-grid').getBoundingClientRect();
        const of = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: Math.round(r.left - list.left), y: Math.round(r.top - list.top), r: Math.round(r.right - list.left), b: Math.round(r.bottom - list.top) }; };
        return {
          corner: of('.studio-board-corner'), col: of('.studio-board-colhead'), colName: of('.studio-board-colhead .studio-board-name'),
          row: of('.studio-board-rowhead'), rowName: of('.studio-board-rowhead .studio-board-name'), card: of('.studio-board-card'),
          badge: of('.studio-board-badge'), current: of('.studio-board-card.current')
        };
      })()`);
    expect(
      await page.evaluate(`(() => { const l = document.querySelector('.studio-board-grid'); return l.scrollWidth > l.clientWidth; })()`)
    ).toBe(true);
    // Back to the grid's start by hand: it opens on the cell the canvas shows.
    await page.locator('.studio-board-grid').hover({ position: { x: 300, y: 200 } });
    await page.mouse.wheel(-5000, -5000);
    await expect
      .poll(() => page.evaluate(`(() => { const l = document.querySelector('.studio-board-grid'); return l.scrollLeft + l.scrollTop; })()`))
      .toBe(0);
    const before = await at();
    expect([before.corner.x, before.corner.y, before.row.x, before.col.y]).toEqual([0, 0, 0, 0]);
    await page.evaluate(`document.querySelector('.studio-board-grid').scrollTo(200, 120)`);
    await expect.poll(async () => (await at()).card.x).toBe(before.card.x - 200);
    const panned = await at();
    // The corner stays where it was; the column's name keeps the top and follows its column; the row's keeps the start
    // and follows its row.
    expect(panned.corner).toEqual(before.corner);
    expect([panned.col.x, panned.col.y]).toEqual([before.col.x - 200, before.col.y]);
    expect([panned.row.x, panned.row.y]).toEqual([before.row.x, before.row.y - 120]);
    // The first column, half under the rows' names, still shows its name, and the frame on the canvas its badge, clear
    // of them; the first row its name, clear of the columns'.
    expect(panned.card.r).toBeGreaterThan(panned.row.r);
    expect(panned.colName.x).toBeGreaterThanOrEqual(panned.row.r);
    expect(panned.badge.x).toBeGreaterThanOrEqual(panned.row.r);
    // The badge holds where it rested over its frame's start, a tab on the frame's top edge, still over the frame.
    expect(before.badge.x).toBe(before.current.x + 8);
    expect(before.badge.b).toBeLessThan(before.current.y);
    expect([panned.badge.x, panned.badge.y]).toEqual([before.badge.x, before.badge.y - 120]);
    expect(panned.badge.r).toBeLessThanOrEqual(panned.current.r);
    expect(panned.rowName.y).toBeGreaterThanOrEqual(panned.col.b);
    // Frames pass under the names and the gaps between them: what shows at the list's top and start is a name.
    const under = (x: number, y: number) =>
      page.evaluate<string>(`(() => {
        const list = document.querySelector('.studio-board-grid').getBoundingClientRect();
        return document.elementFromPoint(list.left + ${x}, list.top + ${y})?.className ?? '';
      })()`);
    expect(await under(4, 4)).toContain('studio-board-corner');
    expect(await under(panned.card.r + 8, panned.col.b - 2)).toContain('studio-board-colhead');
    expect(await under(panned.row.r - 2, panned.col.b + 40)).toContain('studio-board-rowhead');
    // Nothing covers the badge: it is what shows at its middle.
    expect(await under((panned.badge.x + panned.badge.r) / 2, (panned.badge.y + panned.badge.b) / 2)).toContain('studio-board-badge');
    // A frame reached from the keyboard under the names scrolls clear of them, ring and all.
    await page.getByRole('button', { name: /^Show Soft, Large on the canvas/ }).focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(`document.activeElement.getAttribute('aria-label')`)).toBe('Show Plain, Medium on the canvas');
    const focused = await at();
    expect(focused.card.y - 6).toBeGreaterThanOrEqual(focused.col.b);
    expect(focused.card.x - 6).toBeGreaterThanOrEqual(focused.row.r);
    // The heading's title and pickers share its first line, with the close button at its end.
    const line = await page.evaluate<Array<{ mid: number; right: number }>>(`[
      document.querySelector('.studio-board-title'),
      document.querySelector('label[for$="-axis"]'),
      document.querySelector('label[for$="-across"]'),
      document.querySelector('[aria-label="Close the board"]'),
      document.querySelector('.studio-board-head')
    ].map((el) => { const r = el.getBoundingClientRect(); return { mid: Math.round(r.top + r.height / 2), right: Math.round(r.right) }; })`);
    const [title, down, across, close, head] = line;
    for (const el of [down, across, close]) expect(Math.abs(el.mid - title.mid)).toBeLessThanOrEqual(6);
    expect(head.right - close.right).toBeLessThanOrEqual(12);
  });

  /**
   * Whether the cell the canvas shows is whole within the grid, past the rows' names and under the columns'. Its start
   * is its On canvas badge, a tab over the frame's top edge (#5924), which shows with it.
   */
  const revealed = () =>
    page.evaluate<boolean>(`(() => {
      const list = document.querySelector('.studio-board-grid');
      const box = list.getBoundingClientRect();
      const card = list.querySelector('.studio-board-card.current').getBoundingClientRect();
      const badge = list.querySelector('.studio-board-card.current .studio-board-badge').getBoundingClientRect();
      const row = list.querySelector('.studio-board-rowhead').getBoundingClientRect();
      const col = list.querySelector('.studio-board-colhead').getBoundingClientRect();
      const foot = box.top + list.clientHeight - parseFloat(getComputedStyle(list).scrollPaddingBottom);
      const top = Math.min(card.top, badge.top);
      // A card taller than the room shows from its start.
      const tall = card.height > foot - box.top - parseFloat(getComputedStyle(list).scrollPaddingTop);
      return card.left >= row.right && badge.left >= row.right && card.right <= box.left + list.clientWidth + 1
        && top >= col.bottom - 1 && (tall ? top <= col.bottom + 16 : card.bottom <= foot + 1);
    })()`);
  /** How far the grid is scrolled, across and down. */
  const scrolled = () =>
    page.evaluate<number[]>(`(() => { const l = document.querySelector('.studio-board-grid'); return [l.scrollLeft, l.scrollTop]; })()`);
  const view = (patch: Record<string, unknown>) =>
    page.evaluate(
      `window.store.setState((s) => ({ variantStyle: null, definitionMode: { ...s.definitionMode, studio: { ...s.definitionMode.studio, ...${JSON.stringify(patch)} } } }))`
    );
  const grow = (cell: number, height: number) =>
    page.evaluate(`document.querySelectorAll('.studio-board-card')[${cell}].style.minHeight = '${height}px'`);
  const painted = () => page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const pan = async (x: number, y: number) => {
    await page.locator('.studio-board-grid').hover({ position: { x: 300, y: 200 } });
    await page.mouse.wheel(x, y);
  };
  /** The grid on a board with room for one column past the rows' names, opened on its last cell. */
  async function openGrid() {
    await open();
    await boardStyles();
    await page.evaluate(`document.querySelector('#root > div').style.width = '600px'`);
    await view({ variants: { tone: 'o2', size: 'lg' } });
    await page.getByRole('radio', { name: 'Grid' }).click();
    await expect.poll(revealed).toBe(true);
  }

  it('brings the cell chosen into view on entering a grid and on each change of choice (#5900)', async () => {
    await openGrid();
    expect((await scrolled())[0]).toBeGreaterThan(0);
    // One variant at a time, as the preview's choices change.
    for (const variants of [
      { tone: 'o2', size: 'md' },
      { tone: 'o0', size: 'md' },
      { tone: 'o0', size: 'lg' },
      { tone: 'o2', size: 'lg' }
    ]) {
      await view({ variants });
      await expect.poll(revealed).toBe(true);
    }
    // A choice that leaves the same cell chosen brings it back too.
    await pan(-5000, -5000);
    await expect.poll(scrolled).toEqual([0, 0]);
    await view({ sample: 'long' });
    await expect.poll(revealed).toBe(true);
  });

  it('holds the cell chosen in view while frames grow and shrink and the board narrows (#5900)', async () => {
    await openGrid();
    // A save while previews are still loading is not the author moving the grid.
    await page.evaluate('window.store.setState((s) => ({ snapshot: { ...s.snapshot, revision: 2 } }))');
    // A row above grows as its previews load, after the cell was brought into view; shrinking again takes the end of
    // the scroll with it, and the cell is still held.
    for (const height of [900, 0, 700]) {
      await grow(0, height);
      await painted();
      await expect.poll(revealed).toBe(true);
    }
    // The chosen card itself, then taller than the board's room.
    await grow(5, 1200);
    await expect.poll(revealed).toBe(true);
    await page.evaluate(`document.querySelector('#root > div').style.width = '560px'`);
    await painted();
    await expect.poll(revealed).toBe(true);
  });

  it('leaves the grid where the author moved it, and where previews are prepared again (#5900)', async () => {
    await openGrid();
    await pan(-5000, -5000);
    await expect.poll(scrolled).toEqual([0, 0]);
    await grow(0, 900);
    await painted();
    expect(await scrolled()).toEqual([0, 0]);
    // Styling the option already shown is no new choice.
    await page.evaluate(
      `window.store.setState({ variantStyle: { definitionId: ${JSON.stringify(def.id)}, axis: 'tone', variant: 'o2' } })`
    );
    await painted();
    expect(await scrolled()).toEqual([0, 0]);
    // Nor is an edit to the design: the option chosen made its default, or a variant added.
    for (const edit of [
      `{ tone: { ...axes.tone, default: 'o2' } }`,
      `{ weight: { label: 'Weight', default: 'a', options: { a: { label: 'A' }, b: { label: 'B' } } } }`
    ]) {
      await page.evaluate(`window.store.setState((s) => {
        const def = s.snapshot.state.components[${JSON.stringify(def.id)}];
        const axes = def.variantAxes;
        const components = { ...s.snapshot.state.components, [def.id]: { ...def, variantAxes: { ...axes, ...${edit} } } };
        return { snapshot: { ...s.snapshot, state: { ...s.snapshot.state, components } } };
      })`);
      await painted();
      expect(await scrolled()).toEqual([0, 0]);
    }
    // Moved with no input the page hears (a screen reader, the scrollbar dragged), then the previews are prepared
    // again: the cards' new heights move nothing.
    await view({ variants: { tone: 'o2', size: 'md' } });
    await expect.poll(revealed).toBe(true);
    await page.evaluate(`document.querySelector('.studio-board-grid').scrollTo(0, 0)`);
    await painted();
    await page.evaluate('window.store.setState((s) => ({ snapshot: { ...s.snapshot, revision: 2 } }))');
    await grow(0, 1000);
    await painted();
    expect(await scrolled()).toEqual([0, 0]);
  });

  it('keeps focus on the board when the frame it was on goes (#4534)', async () => {
    await open();
    await page.getByRole('radio', { name: 'Grid' }).click();
    await page.getByRole('button', { name: /^Show Soft, Large on the canvas/ }).focus();
    // Back to rows (as an Undo leaving one variant does): the grid's frames go, the one focused with them.
    await page.evaluate(
      'window.store.setState((s) => ({ definitionMode: { ...s.definitionMode, studio: { ...s.definitionMode.studio, boardAcross: undefined } } }))'
    );
    await expect.poll(() => page.evaluate('document.activeElement?.getAttribute("data-testid")')).toBe('studio-board');
  });
});
