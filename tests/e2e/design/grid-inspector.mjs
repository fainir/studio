// Design capture harness for a grid in the Inspector (#5940): its column sizes, row heights and named areas with the
// grid selected, a track's editor and an area's editor open, and the same grid seen from an item placed in one of its
// areas. Two grids, both built from basic elements on Home: the issue's two-cell editorial layout (Narrow, wide columns,
// rows at least 8rem, areas intro and description), and an asymmetric one with an area spanning two columns and one
// spanning two rows. Captured in the ordinary dock and a wider one, light and dark, and with the page at phone width.
// Drives the real (built) app; opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/grid-inspector.mjs
//
// Every capture is checked on screen after it settles; a state that did not render throws instead of writing a
// plausible-looking wrong image. Files are named `{state}--{theme}.png`.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickPreview, createProject, launch, openInspector } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('grid inspector capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'grid-inspector');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-grid-inspector-')));
const BOTH = ['light', 'dark'];

const { app, win, errors } = await launch(WORK, {}, { viewport: { width: 1440, height: 900 } });
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(250);
}

const dock = win.locator('#dock-panel-inspect');

/** The dock with a strip of the canvas beside it, full height. */
async function dockArea() {
  const b = await dock.boundingBox();
  if (!b) throw new Error('the Inspector has no box');
  const vp = win.viewportSize();
  const x = Math.max(0, Math.floor(b.x - 40));
  return { x, y: 0, width: vp.width - x, height: vp.height };
}

/** Capture a state; `check` must be visible at the moment of capture. */
async function shot(state, check, { themes = BOTH, area = 'dock' } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    // Every transition finished, so nothing is caught mid-ease.
    await win.evaluate(() => {
      for (const a of document.getAnimations()) a.finish?.();
    });
    await pause(250);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, clip: area === 'window' ? undefined : await dockArea() });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

/** The Inspector scrolled so a style row sits near its top, under the size band. */
async function scrollTo(selector) {
  const row = dock.locator(selector).first();
  await row.waitFor({ timeout: 15000 });
  await row.evaluate((el) => {
    // The Inspector's own scroller alone: scrollIntoView would also scroll the dock's clipped shell when the list
    // runs out of room, sliding the panel under its own title.
    let s = el.parentElement;
    while (s && !(s.scrollHeight > s.clientHeight && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
    if (!s) return;
    // Clear of the sticky header and size band.
    s.scrollTop = Math.max(0, s.scrollTop + el.getBoundingClientRect().top - s.getBoundingClientRect().top - 150);
  });
  await pause(250);
}

const apply = (operations, label) =>
  win.evaluate(
    async ({ operations, label }) => {
      const r = await window.builder.project.apply({ operations }, { label });
      if (!r.ok) throw new Error(r.error?.message ?? JSON.stringify(r));
      return r.results;
    },
    { operations, label }
  );

try {
  await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
  const frame = await createProject(win, { name: 'Forma Editions', parentDir: join(WORK, 'sites'), starter: 'business' });
  await pause(1500);
  await win.getByRole('radio', { name: 'Desktop', exact: true }).first().click();
  await openInspector(win);

  const home = await win.evaluate(async () => (await window.builder.project.snapshot()).state.site.homePageId);
  const owner = { kind: 'page', id: home };
  const set = (nodeId, property, value) => ({ type: 'node.setStyle', owner, nodeId, scope: 'base', property, value });

  // ---- The issue's two-cell grid: Narrow, wide; rows at least 8rem; intro and description ----
  await apply(
    [
      { type: 'node.insert', newNodeId: 'n_twogrid', owner, parentId: null, index: 2, primitive: 'grid' },
      {
        type: 'node.insert',
        newNodeId: 'n_twohead',
        owner,
        parentId: 'n_twogrid',
        primitive: 'heading',
        text: 'A home that grows with you'
      },
      {
        type: 'node.insert',
        newNodeId: 'n_twopara',
        owner,
        parentId: 'n_twogrid',
        primitive: 'paragraph',
        text: 'Let’s plan your space together. Book a visit with the team to talk through the details.'
      }
    ],
    'Insert the editorial grid'
  );
  await apply(
    [
      set('n_twogrid', 'gridTemplate', '1fr 2fr'),
      set('n_twogrid', 'gridAutoRows', 'minmax(8rem, auto)'),
      set('n_twogrid', 'gridTemplateAreas', '"intro description"'),
      set('n_twohead', 'gridArea', 'intro'),
      set('n_twopara', 'gridArea', 'description')
    ],
    'Name the areas'
  );
  await apply([{ type: 'node.rename', owner, nodeId: 'n_twogrid', name: 'Editorial grid' }], 'Name the grid');

  // ---- An asymmetric grid: lead spans two columns, aside two rows ----
  await apply(
    [
      { type: 'node.insert', newNodeId: 'n_asymgrid', owner, parentId: null, index: 3, primitive: 'grid' },
      {
        type: 'node.insert',
        newNodeId: 'n_asymlead',
        owner,
        parentId: 'n_asymgrid',
        primitive: 'heading',
        text: 'Rooms that work as hard as you do'
      },
      {
        type: 'node.insert',
        newNodeId: 'n_asymbody',
        owner,
        parentId: 'n_asymgrid',
        primitive: 'paragraph',
        text: 'We measure, sketch and plan with you on site.'
      },
      {
        type: 'node.insert',
        newNodeId: 'n_asymquote',
        owner,
        parentId: 'n_asymgrid',
        primitive: 'paragraph',
        text: '“They listened before they drew a line.”'
      },
      {
        type: 'node.insert',
        newNodeId: 'n_asymaside',
        owner,
        parentId: 'n_asymgrid',
        primitive: 'paragraph',
        text: 'Visits run Tuesday to Saturday, and every plan comes with a written summary.'
      }
    ],
    'Insert the asymmetric grid'
  );
  await apply(
    [
      set('n_asymgrid', 'gridTemplate', '2fr 1fr 1fr'),
      set('n_asymgrid', 'gridAutoRows', 'minmax(6rem, auto)'),
      set('n_asymgrid', 'gridTemplateAreas', '"lead lead aside" "body quote aside"'),
      set('n_asymlead', 'gridArea', 'lead'),
      set('n_asymbody', 'gridArea', 'body'),
      set('n_asymquote', 'gridArea', 'quote'),
      set('n_asymaside', 'gridArea', 'aside')
    ],
    'Name the asymmetric areas'
  );
  await apply([{ type: 'node.rename', owner, nodeId: 'n_asymgrid', name: 'Feature grid' }], 'Name the grid');
  await win.locator('.rail [aria-label="Layers"]').click();

  const node = (id) => frame.locator(`[data-so-node="${id}"]`).first();
  /** Select a box on the canvas, as a person would: a click on its edge, clear of its children. */
  async function select(id, title) {
    await node(id).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await pause(300);
    // A grid by its row in Layers (its own box is covered by its items); an item on the canvas, in its middle.
    if (/grid$/.test(title)) await win.locator('[role="tree"][aria-label="Layers"] .list-item', { hasText: title }).first().click();
    else await clickPreview(win, node(id));
    await dock.locator('.insp-head h3', { hasText: title }).first().waitFor({ timeout: 15000 });
    await pause(500);
  }

  // ---- The two-cell grid, selected ----
  await select('n_twogrid', 'Editorial grid');
  await scrollTo('[data-prop="gridTemplate"]');
  await shot('grid-two', '[data-prop="gridTemplateAreas"]');

  // A track's editor, on its first column.
  await dock.locator('[data-prop="gridTemplate"] [data-track="0"]').click();
  await win.locator('.style-track-pop, [data-track-editor]').first().waitFor();
  await pause(300);
  await shot('grid-two-track', '.style-track-pop, [data-track-editor]');
  await win.keyboard.press('Escape');
  await pause(300);

  // The second area's editor.
  await dock.locator('[data-prop="gridTemplateAreas"] [data-area-open]').nth(1).click();
  await dock.locator('[data-area-editor]').first().waitFor();
  await pause(300);
  await shot('grid-two-area', '[data-area-editor]');
  await dock.locator('[data-area-editor] input').first().press('Escape');
  await pause(300);

  // ---- The paragraph in description, seen from the item: the whole window, canvas and dock together ----
  await select('n_twopara', 'Text');
  await scrollTo('[data-grid-place]');
  await shot('item-two', '[data-prop="gridArea"]', { area: 'window' });

  // ---- The asymmetric grid, then its spanning item ----
  await select('n_asymgrid', 'Feature grid');
  await scrollTo('[data-prop="gridTemplate"]');
  await shot('grid-asym', '[data-prop="gridTemplateAreas"]', { themes: ['light'] });
  await select('n_asymaside', 'Text');
  await scrollTo('[data-grid-place]');
  await shot('item-asym', '[data-prop="gridArea"]', { themes: ['light'], area: 'window' });
  // Pointing at another area in the item's map outlines it on the page.
  await dock.locator('[data-grid-place] [data-diagram-area="lead"]').hover();
  await win.locator('.ov-grid-hint').waitFor({ timeout: 10000 });
  await shot('item-asym-hint', '.ov-grid-hint', { themes: ['light'], area: 'window' });
  await win.mouse.move(5, 5);

  // ---- A wider dock: the right panel's splitter moved left from the keyboard ----
  const splitter = win.getByRole('separator', { name: 'Resize right panel' });
  const before = (await dock.boundingBox()).width;
  await splitter.focus();
  for (let i = 0; i < 12; i++) await win.keyboard.press('ArrowLeft');
  await pause(600);
  const after = (await dock.boundingBox()).width;
  if (after < before + 80) throw new Error(`the dock did not widen (${before} to ${after})`);
  await select('n_asymgrid', 'Feature grid');
  await scrollTo('[data-prop="gridTemplate"]');
  await shot('grid-asym-wide', '[data-prop="gridTemplateAreas"]');
  await select('n_asymaside', 'Text');
  await scrollTo('[data-grid-place]');
  await shot('item-asym-wide', '[data-prop="gridArea"]', { themes: ['dark'] });
  for (let i = 0; i < 12; i++) await splitter.press('ArrowRight');
  await pause(600);

  // ---- The page at phone width, the two-cell grid selected ----
  await win.getByRole('radio', { name: 'Phone', exact: true }).first().click();
  await pause(1200);
  await select('n_twogrid', 'Editorial grid');
  await scrollTo('[data-prop="gridTemplate"]');
  await shot('grid-two-phone', '[data-prop="gridTemplateAreas"]', { themes: ['light'], area: 'window' });

  if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`);
} finally {
  await app.close().catch(() => {});
  rmSync(WORK, { recursive: true, force: true });
}

const expected = 15;
const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
console.log(`\n${written.length} captures written to ${OUT} (${files.length} PNGs in the folder)`);
if (written.length !== expected) throw new Error(`expected ${expected} captures, wrote ${written.length}`);
