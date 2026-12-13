/**
 * The list an Add button opens draws the column layouts as a grid of sketches of their columns while nothing is searched
 * (#5670): two rows of five, the basic elements in view under them, the highlighted layout named in its heading. The
 * arrows move by the grid's rows and along them; search turns the layouts back into rows. One element carries the
 * focus ring, the field; the row or tile Enter adds is the house selected row. The real component and the real
 * stylesheets, in a real browser.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// Imported only so a change to these stylesheets reaches this test through the import graph (test:changed runs the tests a
// branch's changes reach). The page reads them from disk below.
import '../../src/renderer/src/styles/tokens.css?raw';
import '../../src/renderer/src/styles/reset.css?raw';
import '../../src/renderer/src/styles/primitives.css?raw';
import '../../src/renderer/src/panels/Canvas.css?raw';
import '../../src/renderer/src/panels/InsertPanel.css?raw';
import { BASICS } from '../../src/shared/insert-search';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://quick-insert-layouts.test';
const src = (path: string) => JSON.stringify(resolve('src', path));
const read = (n: string) => readFileSync(resolve(`src/renderer/src/${n}.css`), 'utf8');
const layers = /^@layer [\w, ]+;$/m.exec(read('styles/index'))?.[0];
if (!layers) throw new Error('styles/index.css no longer declares the layer order');
const css = [layers, ...['styles/tokens', 'styles/reset', 'styles/primitives', 'panels/Canvas', 'panels/InsertPanel'].map(read)].join('\n');

const LAYOUTS = BASICS.filter((b) => b.layout).map((b) => b.name);
const ELEMENTS = BASICS.filter((b) => !b.layout).map((b) => b.name);

// The + inside a container: the column layouts (the first `layouts` of them, as a slot that takes only some offers),
// then the basic elements, as quickItems lists them. With `refuse`, every choice is refused with that reason.
const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { QuickInsert } from ${src('renderer/src/panels/QuickInsert')};`,
  `import { BASICS, COLUMN_LAYOUTS, basicHay, basicSpec, searchedAs } from ${src('shared/insert-search')};`,
  'window.so = { closed: [], chosen: [] };',
  'window.mount = ({ layouts = 10, elements = true, refuse = null } = {}) => {',
  "  const trigger = document.getElementById('add');",
  '  const r = trigger.getBoundingClientRect();',
  '  const offered = [...BASICS.filter((b) => b.layout).slice(0, layouts), ...(elements ? BASICS.filter((b) => !b.layout) : [])];',
  "  const items = offered.map((b) => ({ key: 'e:' + b.id, kind: 'element', name: b.name, hay: basicHay(b), ...searchedAs(b.tags), group: b.layout ? COLUMN_LAYOUTS : 'Basic elements', spec: basicSpec(b), icon: b.icon }));",
  "  const root = createRoot(document.getElementById('root'));",
  '  const anchor = { left: r.left, top: r.top, width: r.width, height: r.height };',
  '  let refused = null;',
  "  const render = () => flushSync(() => root.render(h(QuickInsert, { title: 'Add inside Row', search: 'Search elements', items, anchor, trigger, refused,",
  '    onChoose: (it) => { window.so.chosen.push(it.key); if (refuse) { refused = refuse; render(); } },',
  '    onClose: (back) => { window.so.closed.push(back); root.unmount(); } })));',
  '  render();',
  '};'
].join('\n');

const html = (appearance: 'light' | 'dark') =>
  `<!doctype html><html data-appearance="${appearance}"><meta charset="utf-8"><style>${css}</style><style>
  body { margin: 0; background: var(--bg); }
  #add { position: absolute; top: 40px; left: 200px; width: 28px; height: 28px; }
</style><body><button id="add" class="icon-btn" aria-label="Add">+</button><div id="root"></div><script src="/app.js"></script>`;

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
        name: 'quick-insert-layouts',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('QuickInsert did not bundle');
  return chunk.code;
}

describe.skipIf(!browserInstalled)('the quick insert list’s column layouts (#5670)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  const open = async ({
    appearance = 'light',
    dir = 'ltr',
    ...options
  }: { appearance?: 'light' | 'dark'; dir?: 'ltr' | 'rtl'; layouts?: number; elements?: boolean; refuse?: string } = {}) => {
    await page.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({ contentType: 'text/html; charset=utf-8', body: html(appearance) })
    );
    await page.goto(`${SITE}/`);
    await page.evaluate(`document.documentElement.setAttribute('dir', ${JSON.stringify(dir)})`);
    await page.evaluate(`mount(${JSON.stringify(options)})`);
    await page.getByRole('dialog').waitFor();
  };

  beforeEach(async () => {
    errors = [];
    // Without its opening animation, which scales it as it pops in, so what is measured is where it settles.
    context = await browser.newContext({ viewport: { width: 800, height: 760 }, reducedMotion: 'reduce' });
    context.setDefaultTimeout(5_000);
    page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  const search = () => page.getByRole('combobox', { name: 'Search elements' });
  const tiles = () => page.locator('.qi-tile');
  /** The name of the option the arrows have highlighted, as the field announces it. */
  const highlighted = () =>
    page.evaluate(
      `(() => { const id = document.querySelector('[role="combobox"]').getAttribute('aria-activedescendant'); return id ? document.getElementById(id).textContent : null; })()`
    ) as Promise<string | null>;
  /** The name the layouts' heading shows: the highlighted layout's, if one is. */
  const lit = () =>
    page
      .locator('[data-testid="quick-insert-lit"]')
      .textContent({ timeout: 200 })
      .catch(() => null);
  const press = async (...keys: string[]) => {
    for (const key of keys) await search().press(key);
  };
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  /** Runs `fn`, written as source (this file is compiled without the DOM's types), on the first element `selector` finds, or on all of them. */
  const on = <T>(selector: string, fn: string) =>
    page.evaluate(`(${fn})(document.querySelector(${JSON.stringify(selector)}))`) as Promise<T>;
  const onAll = <T>(selector: string, fn: string) =>
    page.evaluate(`(${fn})([...document.querySelectorAll(${JSON.stringify(selector)})])`) as Promise<T>;

  it('draws the column layouts as two rows of five sketches, with the basic elements in view under them', async () => {
    await open();
    expect(LAYOUTS).toHaveLength(10);
    expect(await tiles().count()).toBe(10);
    expect(await page.locator('.qi-tile .layout-sketch').count()).toBe(10);
    const tops = await onAll<number[]>('.qi-tile', '(els) => els.map((el) => Math.round(el.getBoundingClientRect().top))');
    expect(new Set(tops.slice(0, 5)).size).toBe(1);
    expect(new Set(tops.slice(5)).size).toBe(1);
    expect(tops[5]).toBeGreaterThan(tops[0]);
    // Every tile is an option named for its layout.
    expect(await onAll('[role="option"]', '(els) => els.slice(0, 10).map((el) => el.textContent)')).toEqual(LAYOUTS);
    // Each tile draws its layout: as many cells as it makes, and the splits mirror each other.
    const cells = await onAll<number[][]>(
      '.qi-tile',
      `(els) => els.map((el) => [...el.querySelectorAll('.layout-sketch > i:not(.track)')].map((i) => Math.round(i.getBoundingClientRect().width * 10) / 10))`
    );
    expect(cells.map((c) => c.length)).toEqual([2, 3, 4, 2, 2, 2, 1, 4, 3, 4]);
    expect(cells[3][0]).toBeLessThan(cells[3][1]);
    expect(cells[4][0]).toBeGreaterThan(cells[4][1]);
    expect(cells[3][0]).toBeCloseTo(cells[4][1], 0);
    expect(await tiles().nth(6).locator('i.track').count()).toBe(12);
    // The first basic elements show without scrolling.
    const list = await box('.qi-list');
    expect(await on('.qi-list', '(el) => el.scrollTop')).toBe(0);
    for (const name of ELEMENTS.slice(0, 4)) {
      const row = (await page.getByRole('option', { name, exact: true }).boundingBox())!;
      expect(row.y + row.height).toBeLessThanOrEqual(list.y + list.height);
    }
    // The first layout is highlighted and named.
    expect(await highlighted()).toBe('2 columns');
    expect(await lit()).toBe('2 columns');
  });

  it('spaces each icon from its name, and lines the heading, the icons, the field’s glyph and its words up with the rows', async () => {
    await open();
    const heading = page.getByRole('option', { name: 'Heading', exact: true });
    const icon = (await heading.locator('.menu-lead').boundingBox())!;
    const name = (await heading.locator('.qi-name').boundingBox())!;
    expect(name.x - (icon.x + icon.width)).toBeCloseTo(9, 0);
    // "Basic elements" and "Column layouts" start where the rows' icons do, as does the search glyph and the title.
    for (const head of await page.locator('.qi-head-text').all()) expect((await head.boundingBox())!.x).toBeCloseTo(icon.x, 0);
    expect((await box('.qi-search > svg')).x).toBeCloseTo(icon.x, 0);
    const start = '(el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingInlineStart)';
    const title = await on<number>('.qi-title', start);
    expect(title).toBeCloseTo(icon.x, 0);
    // What is typed starts where the rows' names do.
    const words = await on<number>('[role="combobox"]', start);
    expect(words).toBeCloseTo(name.x, 0);
  });

  for (const appearance of ['light', 'dark'] as const)
    it(`gives only the field the focus ring, and the highlighted tile or row the selected row’s 1px ring (${appearance})`, async () => {
      await open({ appearance });
      const rings = () =>
        page.evaluate(
          `[...document.querySelectorAll('.quick-insert *')].filter((el) => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; }).map((el) => el.getAttribute('role') ?? el.className)`
        );
      const ring = (selector: string) =>
        on<{ width: string; style: string; color: string; fill: string }>(
          selector,
          '(el) => { const s = getComputedStyle(el); return { width: s.outlineWidth, style: s.outlineStyle, color: s.outlineColor, fill: s.backgroundColor }; }'
        );
      const accent = await page.evaluate(
        `(() => { const p = document.createElement('i'); p.style.color = 'var(--accent)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`
      );
      expect(await rings()).toEqual(['combobox']);
      const tile = await ring('.qi-tile[aria-selected="true"]');
      expect(tile).toMatchObject({ width: '1px', style: 'solid', color: accent });
      expect(tile.fill).not.toBe('rgba(0, 0, 0, 0)');
      // A pointer resting on another tile paints no second highlight.
      const other = (await tiles().nth(9).boundingBox())!;
      await page.mouse.move(other.x + 4, other.y + 4);
      await page.mouse.move(other.x + 5, other.y + 5);
      expect(await highlighted()).toBe(LAYOUTS[9]);
      expect(
        await onAll(
          '.qi-tile[aria-selected="false"]',
          `(els) => els.filter((el) => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)').length`
        )
      ).toBe(0);
      // Up from the second row's end to the first row's, then along it to its start.
      await press('ArrowUp');
      expect(await highlighted()).toBe(LAYOUTS[4]);
      await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
      expect(await highlighted()).toBe(LAYOUTS[0]);
      // Down past the grid: a row is highlighted the same way, and still only the field has the ring.
      await press('ArrowDown', 'ArrowDown');
      expect(await highlighted()).toBe('Heading');
      expect(await rings()).toEqual(['combobox']);
      expect(await ring('.qi-item[aria-selected="true"]')).toMatchObject({ width: '1px', style: 'solid', color: accent });
    });

  it('moves along the grid’s rows with Left and Right, by its rows with Up and Down, and out to the basic elements', async () => {
    await open();
    await press('ArrowRight', 'ArrowRight');
    expect(await lit()).toBe('4 columns');
    expect(await highlighted()).toBe('4 columns');
    await press('ArrowDown');
    expect(await lit()).toBe(LAYOUTS[7]);
    await press('ArrowDown');
    expect(await highlighted()).toBe(ELEMENTS[0]);
    expect(await lit()).toBeNull();
    // Up from the first row below the grid enters its last row at the start, then follows that column up.
    await press('ArrowUp');
    expect(await highlighted()).toBe(LAYOUTS[5]);
    await press('ArrowUp');
    expect(await highlighted()).toBe(LAYOUTS[0]);
    // Up from the top of the list goes round to its end.
    await press('ArrowUp');
    expect(await highlighted()).toBe(ELEMENTS.at(-1));
    await press('ArrowDown');
    expect(await highlighted()).toBe(LAYOUTS[0]);
    // Left and Right stop at a row's ends.
    await press('ArrowLeft');
    expect(await highlighted()).toBe(LAYOUTS[0]);
    await press(...Array<string>(6).fill('ArrowRight'));
    expect(await highlighted()).toBe(LAYOUTS[4]);
    await press('ArrowDown', 'ArrowLeft', 'ArrowLeft', 'Enter');
    expect(await page.evaluate('so.chosen')).toEqual(['e:bento']);
  });

  it('keeps Down in the grid when its last row is short, and leaves from it', async () => {
    await open({ layouts: 7 });
    expect(await tiles().count()).toBe(7);
    await press('ArrowRight', 'ArrowRight', 'ArrowDown');
    expect(await highlighted()).toBe(LAYOUTS[6]);
    await press('ArrowDown');
    expect(await highlighted()).toBe(ELEMENTS[0]);
  });

  it('mirrors Left and Right right to left', async () => {
    await open({ dir: 'rtl' });
    await press('ArrowLeft');
    expect(await highlighted()).toBe(LAYOUTS[1]);
    await press('ArrowRight');
    expect(await highlighted()).toBe(LAYOUTS[0]);
  });

  it('lists the layouts as named rows with their sketches while searching, and leaves the field its Left and Right', async () => {
    await open();
    await search().fill('5/7');
    expect(await tiles().count()).toBe(0);
    const first = page.getByRole('option').first();
    expect(await first.textContent()).toBe('5 / 7 split');
    expect(await first.locator('.qi-mini .layout-sketch').count()).toBe(1);
    expect(await highlighted()).toBe('5 / 7 split');
    await press('ArrowLeft');
    expect(await on('[role="combobox"]', '(el) => el.selectionStart')).toBe(2);
    await search().fill('');
    expect(await tiles().count()).toBe(10);
    expect(await lit()).toBe('2 columns');
  });

  it('starts a search, and the whole list again, at its first option, wherever the arrows had got to', async () => {
    await open();
    await press('ArrowDown', 'ArrowDown', 'ArrowDown');
    expect(await highlighted()).toBe(ELEMENTS[1]);
    await search().fill('split');
    expect(await highlighted()).toBe('5 / 7 split');
    await press('ArrowDown');
    await search().fill('');
    expect(await highlighted()).toBe(LAYOUTS[0]);
  });

  it('heads a list of layouts alone, so the highlighted one is named', async () => {
    await open({ layouts: 3, elements: false });
    expect(await tiles().count()).toBe(3);
    expect(await page.locator('.qi-head-text').allTextContents()).toEqual(['Column layouts']);
    expect(await lit()).toBe(LAYOUTS[0]);
    // The one short row is both the grid's first and last: Down goes round to the start of the list, Up to its end.
    await press('ArrowRight', 'ArrowDown');
    expect(await highlighted()).toBe(LAYOUTS[0]);
    await press('ArrowUp');
    expect(await highlighted()).toBe(LAYOUTS[2]);
  });

  it('keeps the order of a split’s name right to left', async () => {
    await open({ dir: 'rtl' });
    await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft');
    expect(await lit()).toBe('5 / 7 split');
    // The 5 is drawn before (left of) the 7, as written.
    const [five, seven] = await on<number[]>(
      '[data-testid="quick-insert-lit"]',
      `(el) => ['5', '7'].map((d) => { const t = el.querySelector('bdi').firstChild; const r = document.createRange(); const i = t.textContent.indexOf(d); r.setStart(t, i); r.setEnd(t, i + 1); return r.getBoundingClientRect().left; })`
    );
    expect(five).toBeLessThan(seven);
  });

  it('says why a layout was refused under the grid, and adds nothing on a second Enter', async () => {
    await open({ refuse: 'A Row takes no Grid here.' });
    await press('Enter');
    const why = page.locator('.qi-why');
    await expect.poll(() => why.textContent()).toBe('A Row takes no Grid here.');
    const tile = page.locator('.qi-tile[aria-selected="true"]');
    expect(await tile.getAttribute('aria-disabled')).toBe('true');
    const described = await tile.getAttribute('aria-describedby');
    expect(described).toBeTruthy();
    expect(described).toBe(await why.getAttribute('id'));
    // Refused, it is drawn unavailable: the neutral fill inside the control edge, not the accent.
    expect(await on('.qi-tile[aria-selected="true"]', '(el) => getComputedStyle(el).outlineWidth')).toBe('1px');
    expect(await why.isVisible()).toBe(true);
    await press('Enter');
    expect(await page.evaluate('so.chosen')).toEqual(['e:columns-2']);
    // Moving on, the list follows the arrows, not the reason: Up goes round to the last option, kept in view.
    await press('ArrowUp');
    expect(await highlighted()).toBe(ELEMENTS.at(-1));
    const list = await box('.qi-list');
    const last = (await page.locator('[role="option"][aria-selected="true"]').boundingBox())!;
    expect(last.y).toBeGreaterThanOrEqual(list.y - 0.5);
    expect(last.y + last.height).toBeLessThanOrEqual(list.y + list.height + 0.5);
  });
});
