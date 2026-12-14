// Background layers capture harness (#5952): drives the real (built) app at 1280 × 800 to a short callout (a heading
// and a paragraph in a Grid) over a photograph, with a gradient above the picture whose first stop follows a site
// colour and whose middle stop is see-through, and writes the whole window in each state that carries design weight:
// the stack, the gradient being edited (its middle stop chosen), the picture's crop, each at desktop and phone width,
// and a single picture. The editor and the page are captured together, since judging one against the other is the
// point. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/background-layers.mjs
//
// Each capture is verified after it settles; a state that did not render throws instead of writing a
// plausible-looking wrong image. Files are named `{state}--{theme}.png`.
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch, openInspector, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('background layers capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'background-layers');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-background-layers');
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const HEADING = 'A home that grows with you';
const TEXT = 'Let’s plan your space together. Book a visit with the team to talk through the details.';

const { app, win, errors } = await launch(WORK, {}, { viewport: { width: 1280, height: 800 } });
win.setDefaultTimeout(20000);
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const frame = await createProject(win, { name: 'Forma Editions', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
const dock = win.locator('#dock-panel-inspect');

// The first stop follows the theme's Inverse colour, so it changes when that colour does.
// ---- The callout: a Grid near the top of Home, a heading and a paragraph in it ----
const setup = await win.evaluate(
  async ([heading, text]) => {
    const s = await window.builder.project.snapshot();
    const page = s.state.pages[s.state.site.homePageId];
    const owner = { kind: 'page', id: page.id };
    // A portrait picture, as the issue's was, so the desktop crop is narrow and the phone crop tall.
    const assets = Object.values(s.state.assets.assets).filter((a) => a.width && a.height);
    const asset = assets.find((a) => a.height > a.width) ?? assets[0];
    const r = await window.builder.project.apply(
      { operations: [{ type: 'node.insert', owner, parentId: null, index: 2, primitive: 'grid' }] },
      { label: 'Insert the callout' }
    );
    if (!r.ok) return { error: JSON.stringify(r.error ?? r) };
    const grid = r.results[0].nodeId;
    const filled = await window.builder.project.apply(
      {
        operations: [
          { type: 'node.insert', owner, parentId: grid, primitive: 'heading', text: heading },
          { type: 'node.insert', owner, parentId: grid, primitive: 'paragraph', text }
        ]
      },
      { label: 'Fill the callout' }
    );
    if (!filled.ok) return { error: JSON.stringify(filled.error ?? filled) };
    return { pageId: page.id, grid, asset: asset?.id };
  },
  [HEADING, TEXT]
);
if (setup.error) throw new Error(`could not make the callout: ${setup.error}`);
if (!setup.asset) throw new Error('the starter has no sample pictures');
const owner = { kind: 'page', id: setup.pageId };
const apply = (operations) =>
  win.evaluate((ops) => window.builder.project.apply({ operations: ops }, { label: 'Capture setup' }), operations);
const style = (property, value, scope = 'base') => ({ type: 'node.setStyle', owner, nodeId: setup.grid, scope, property, value });
const GRADIENT = `linear-gradient(115deg, var(--so-color-inverse) 0%, rgb(20 28 48 / 0.45) 48%, transparent 100%)`;
const TWO = {
  layers: [
    { type: 'gradient', gradient: GRADIENT },
    { type: 'image', assetId: setup.asset }
  ]
};
const ONE = { layers: [{ type: 'image', assetId: setup.asset }] };
const made = await apply([
  style('backgroundImage', TWO),
  style('color', '#ffffff'),
  style('paddingBlock', '112px'),
  style('paddingInline', '24px')
]);
if (!made.ok) throw new Error(`could not style the callout: ${JSON.stringify(made.error ?? made)}`);
const onPage = frame.locator(`[data-so-ctx="page:${setup.pageId}"][data-so-node="${setup.grid}"]`).first();
await frame.getByText(HEADING).first().waitFor();

// ---- Select it from Layers, as a person would, and show its Background layers ----
const rail = win.locator('.rail [aria-label="Layers"]');
if ((await rail.getAttribute('aria-pressed')) !== 'true') await rail.click();
const row = win.locator(`[role="tree"][aria-label="Layers"] [data-owner="page:${setup.pageId}"][data-node="${setup.grid}"]`).first();
await row.click();
for (let i = 0; i < 40 && (await row.getAttribute('aria-selected')) !== 'true'; i++) await pause(250);
if ((await row.getAttribute('aria-selected')) !== 'true') throw new Error('could not select the callout');
await openInspector(win);
const styleHead = dock.locator('.section-head', { hasText: 'Style' }).first();
await styleHead.waitFor();
if ((await styleHead.getAttribute('aria-expanded')) === 'false') await styleHead.click();
const bgRow = dock.locator('.style-row[data-prop="backgroundImage"]').first();
const layer = (n) => bgRow.locator('.style-layer').nth(n);

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
}
/** Put `target` at the top of the dock's scroll (or `where` within it), so the same part of the editor shows every time. */
async function scrollDock(target, where = 'start') {
  await target.waitFor();
  await target.evaluate((el, block) => {
    el.scrollIntoView({ block, behavior: 'instant' });
    // The size and state pickers stay at the top of the dock as it scrolls: the target starts below them.
    if (block !== 'start') return;
    let box = el.parentElement;
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
    const sticky = box?.querySelector('.style-scope');
    if (box && sticky) box.scrollTop -= sticky.getBoundingClientRect().bottom - box.getBoundingClientRect().top + 8;
  }, where);
  await pause(300);
}
/** The whole window, in each theme, once `check` holds. */
async function shot(state, check, themes = BOTH, { holding = false } = {}) {
  // The pointer rests on the status bar, so no tooltip or hover is caught in the picture (unless a drag holds it).
  if (!holding) await win.mouse.move(640, 790);
  for (const theme of themes) {
    await setTheme(theme);
    await pause(250);
    if (!(await check())) {
      await win.screenshot({ path: join(OUT, `failed-${state}--${theme}.png`) });
      throw new Error(`state "${state}" (${theme}) failed its check; refusing to write`);
    }
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}
const visible = (loc) => loc.isVisible().catch(() => false);
const inView = async (loc) => {
  if (!(await visible(loc))) return false;
  const b = await loc.boundingBox();
  return !!b && b.y >= 0 && b.y + 20 <= 800;
};
const device = (name) => win.locator('.toolbar').getByRole('radio', { name, exact: true }).first();
const sizeRadio = (name) => dock.getByRole('radio', { name: new RegExp(`^${name}`) }).first();
const editor = () => win.locator('.gradient-editor').first();
const midStop = () => editor().locator('.gradient-stop').nth(1);

/**
 * The gradient layer's editor, open on its middle stop: a press on the layer's gradient swatch where it opens a
 * picker, or the layer itself where its editor is in the panel.
 */
async function openGradient({ choose = true } = {}) {
  if (!(await visible(editor()))) {
    const opener = layer(0).locator('[data-layer-open], [data-color-pick]').first();
    await opener.click();
  }
  await editor().waitFor();
  // A stop chosen before (at another width) stays chosen where the editor remembers it: only chosen here otherwise.
  // Coming back at another width, nothing is clicked: the check proves the stop was remembered.
  if (choose && !(await midStop().getAttribute('class')).includes('chosen')) await midStop().click();
  await pause(400);
}
async function closeGradient() {
  // A picker over the canvas closes with Escape from inside it; an editor in the panel stays.
  if (await visible(win.locator('.color-pop'))) {
    await midStop().focus();
    await win.keyboard.press('Escape');
    await win.locator('.color-pop').waitFor({ state: 'detached' });
  }
  await pause(200);
}
const focusEditor = () => bgRow.locator('.focus-editor').first();
async function showFocus() {
  const open = layer(1).locator('[data-layer-open]').first();
  if (!(await visible(focusEditor())) && (await visible(open))) await open.click();
  // From the stack's top: its lines and the crop fit together, as an author sees them while moving the crop.
  await scrollDock(bgRow);
}
const outlined = async () => (await onPage.boundingBox()) !== null;

// ---- Desktop: the stack, then the gradient's middle stop, then the picture's crop ----
await device('Desktop').click();
await pause(800);
await onPage.scrollIntoViewIfNeeded();
await pause(400);
await scrollDock(bgRow);
await shot('stack-desktop', async () => (await layer(1).count()) === 1 && (await inView(layer(0))) && (await outlined()));
await openGradient();
await scrollDock(bgRow);
await shot('gradient-desktop', async () => (await visible(editor())) && (await midStop().getAttribute('class')).includes('chosen'));
// Mid-drag: the middle stop held and carried right, the canvas showing the step before anything is saved (#5952).
{
  // The canvas is scaled to fit, so the callout is measured from the page's own frame: everything left of the dock.
  const dockBox = await dock.boundingBox();
  const canvasNow = () => win.screenshot({ clip: { x: 0, y: 0, width: Math.floor(dockBox.x), height: 800 } });
  const before = await canvasNow();
  const b = await midStop().boundingBox();
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await win.mouse.down();
  for (let dx = 10; dx <= 80; dx += 10) {
    await win.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2);
    await pause(40);
  }
  await pause(500);
  await shot(
    'drag-desktop',
    async () => {
      const at = Number(await midStop().getAttribute('aria-valuenow'));
      const shown = !(await canvasNow()).equals(before);
      if (!(at > 60 && shown)) console.log(`drag check: stop at ${at}%, canvas changed ${shown}`);
      return at > 60 && shown;
    },
    LIGHT,
    { holding: true }
  );
  // Called off: nothing is saved, and the canvas goes back.
  await win.keyboard.press('Escape');
  await win.mouse.up();
  await pause(600);
}
await closeGradient();
await showFocus();
await shot('focus-desktop', async () => (await inView(layer(0))) && (await inView(focusEditor().locator('.focus-stage'))), LIGHT);

// ---- Phone: the same stop and the same crop at phone width, editing Phone only as the issue did ----
await device('Phone').click();
await pause(900);
await onPage.scrollIntoViewIfNeeded();
await sizeRadio('Phone').click();
await pause(500);
await scrollDock(bgRow);
await openGradient({ choose: false });
await scrollDock(bgRow);
await shot('gradient-phone', async () => (await visible(editor())) && (await midStop().getAttribute('class')).includes('chosen'), LIGHT);
await closeGradient();
await showFocus();
await shot('focus-phone', async () => (await inView(layer(0))) && (await inView(focusEditor().locator('.focus-stage'))), LIGHT);
await sizeRadio('All sizes').click();
await pause(300);

// ---- A single picture, at desktop width ----
await device('Desktop').click();
await pause(800);
const single = await apply([style('backgroundImage', ONE)]);
if (!single.ok) throw new Error(`could not set a single picture: ${JSON.stringify(single.error ?? single)}`);
await pause(800);
await onPage.scrollIntoViewIfNeeded();
await scrollDock(bgRow);
await shot('single-desktop', async () => (await layer(0).count()) === 1 && (await layer(1).count()) === 0 && (await inView(layer(0))));

if (errors.length) throw new Error(`page errors: ${errors.join('\n')}`);
await app.close();
cleanup?.();
const files = readdirSync(OUT).filter((f) => f.endsWith('.png') && !f.startsWith('failed-'));
console.log(`wrote ${written.length} captures; ${files.length} PNGs in ${OUT}`);
if (written.length !== 10) throw new Error(`expected 10 captures, wrote ${written.length}`);
