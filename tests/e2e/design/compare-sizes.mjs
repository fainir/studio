// Design capture harness for Compare sizes (#5380, #5875): the canvas beside its page at Desktop, Tablet and Phone, with
// the Inspector open, on the Studio starter's Home page. A photo-heavy split section (Content with image, its heading
// lengthened) and a text-heavy one (Text section) are each selected and brought into view in every size, at the three
// window sizes the workspace has to hold: wide (1720 × 940, Phone on the canvas), standard (1440 × 900, Tablet and
// Desktop) and compact (1100 × 700). Also in Preview, with keyboard focus on a size's control, and the pane close up,
// in light and dark. Drives the real (built) app. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/compare-sizes.mjs
//
// Every capture is checked on screen after it settles (each size's page loaded, the selection outlined in each); a
// state that did not render throws instead of writing a plausible-looking wrong image. Files are `{state}--{theme}.png`.
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch, openInspector, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('compare sizes capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'compare-sizes');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];
const HEADING = 'First we listen. Then we draw the plans.';

const { WORK, cleanup } = scratch('design-compare-sizes');
const { app, win, errors } = await launch(WORK, {}, { viewport: { width: 1440, height: 900 } });
win.setDefaultTimeout(20000);
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const cdp = await win.context().newCDPSession(win);
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

const frame = await createProject(win, {
  name: 'Cape Town Creative',
  parentDir: join(WORK, 'sites'),
  starter: 'studio',
  sampleImages: true
});
const home = await win.evaluate(async () => {
  const s = await window.builder.project.snapshot();
  const page = s.state.pages[s.state.site.homePageId];
  const named = (name) => page.rootIds.find((id) => s.state.components[page.nodes[id].definitionId]?.name === name);
  return { pageId: page.id, split: named('Content with image'), text: named('Text section') };
});
if (!home.split || !home.text) throw new Error(`the Studio Home page lacks its sections: ${JSON.stringify(home)}`);
const sectionSel = (id) => `[data-so-ctx="page:${home.pageId}"][data-so-node="${id}"]`;

// The split section's heading made longer, as the issue's author did, so it wraps differently at each size.
const r = await win.evaluate(
  ([pageId, nodeId, value]) =>
    window.builder.project.apply({
      operations: [{ type: 'instance.setProp', owner: { kind: 'page', id: pageId }, nodeId, prop: 'heading', value }],
      label: 'Longer heading'
    }),
  [home.pageId, home.split, HEADING]
);
if (!r.ok) throw new Error(`could not change the heading: ${JSON.stringify(r)}`);

await openInspector(win);
await win.locator('.toolbar .zoom-btn').click();
await win.getByRole('menuitemcheckbox', { name: /Compare sizes/ }).click();
await win.locator('[data-testid="size-compare"]').waitFor();

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(350);
}
const device = (name) => win.locator(`.toolbar [role="radio"][aria-label="${name}"]`);
const mode = (name) => win.locator('.toolbar').getByRole('radio', { name, exact: true });
// The sizes drawn with a page: stacked, the size on the canvas is its line alone.
const cards = () => win.locator('[data-testid="size-compare"] .size-compare-card:not(.collapsed)');
const sizeFrame = (size) => win.frameLocator(`.size-compare-card[data-size="${size}"] iframe`);

async function windowSize(width, height) {
  await win.setViewportSize({ width, height });
  await pause(900);
}

/** Every size's page loaded; with `outlined`, the selection outlined in each. Throws rather than letting a shot lie. */
async function verify(what, { outlined = true } = {}) {
  const end = Date.now() + 30000;
  for (;;) {
    const state = await win.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-testid="size-compare"] .size-compare-card:not(.collapsed)')];
      return cards.map((c) => ({
        size: c.dataset.size,
        ready: !!c.querySelector('.size-compare-page[data-state="ready"]'),
        outlined: c.querySelectorAll('.size-compare-selected').length
      }));
    });
    const ok = state.length > 0 && state.every((c) => c.ready && (!outlined || c.outlined > 0));
    if (ok) return;
    if (Date.now() > end) throw new Error(`${what}: the sizes did not settle: ${JSON.stringify(state)}; refusing to write`);
    await pause(250);
  }
}

/** Select a section on the canvas by a press in its side padding, and check the canvas says so. */
async function selectSection(id) {
  const el = frame.locator(sectionSel(id)).first();
  await el.evaluate((node) =>
    [node, ...node.querySelectorAll('*')]
      .find((n) => n.getBoundingClientRect().height > 0)
      ?.scrollIntoView({ block: 'center', behavior: 'instant' })
  );
  await pause(900);
  // The section's wrapper draws no box of its own: its first drawn element is the section, measured in the page and
  // drawn into the window at the canvas's scale.
  const inner = await el.evaluate((node) => {
    const drawn = [node, ...node.querySelectorAll('*')].find((n) => n.getBoundingClientRect().height > 0);
    const r = drawn?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, height: r.height, width: innerWidth } : null;
  });
  const at = await win.locator('.frame-box iframe').first().boundingBox();
  if (!inner || !at) throw new Error(`section ${id} has no box on the canvas`);
  const s = at.width / inner.width;
  // The section's own padding, beside its content, a third of the way down: the section, never a part in it.
  await win.mouse.click(at.x + (inner.x + 5) * s, at.y + (inner.y + inner.height / 3) * s);
  const end = Date.now() + 10000;
  for (;;) {
    const ref = JSON.parse((await win.locator('.canvas').getAttribute('data-selected-ref')) ?? 'null');
    if (ref && ref.nodeId === id && !(ref.instancePath?.length > 0)) break;
    if (Date.now() > end) {
      if (process.env.DESIGN_DEBUG)
        (await win.screenshot({ path: join(OUT, `debug-select.png`) }), console.log(JSON.stringify({ inner, at })));
      throw new Error(`section ${id} was not selected: ${JSON.stringify(ref)}`);
    }
    await pause(150);
  }
}

/** Scroll a page so the section's top sits under its sticky header. */
const toSectionTop = (node) => {
  // The wrapper draws no box: its first drawn element is the section.
  const el = [node, ...node.querySelectorAll('*')].find((n) => n.getBoundingClientRect().height > 0);
  el?.scrollIntoView({ block: 'start', behavior: 'instant' });
  const head = document.querySelector('header');
  const pos = head ? getComputedStyle(head).position : '';
  if (head && (pos === 'sticky' || pos === 'fixed')) window.scrollBy({ top: -head.getBoundingClientRect().height, behavior: 'instant' });
};

/**
 * The canvas and each size's page scrolled so the section's top sits under its sticky header: the content already in
 * view, as the issue asks (bringing it there by itself is #5874).
 */
async function bringIntoView(id) {
  await frame.locator(sectionSel(id)).first().evaluate(toSectionTop);
  const sizes = await cards().evaluateAll((els) => els.map((c) => c.dataset.size));
  for (const size of sizes) await sizeFrame(size).locator(sectionSel(id)).first().evaluate(toSectionTop);
  await pause(700);
}

async function region(area) {
  const vp = win.viewportSize();
  if (area === 'window') return { x: 0, y: 0, width: vp.width, height: vp.height };
  const b = await win.locator('[data-testid="size-compare"]').boundingBox();
  if (!b) throw new Error('the pane has no box');
  return { x: Math.floor(b.x), y: Math.floor(b.y), width: Math.ceil(b.width), height: Math.ceil(b.height) };
}

/** Capture a state in each theme, verified after it settles. */
async function shot(state, { themes = BOTH, area = 'window', outlined = true, keepPointer = false } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    if (!keepPointer) await win.mouse.move(24, win.viewportSize().height - 60);
    await pause(300);
    await verify(`${state} (${theme})`, { outlined });
    const path = join(OUT, `${state}--${theme}.png`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...(await region(area)), scale: 1 } });
    writeFileSync(path, Buffer.from(data, 'base64'));
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

async function scene(name, { width, height, size, section, themes = BOTH, pane = false }) {
  await windowSize(width, height);
  await device(size).click();
  await pause(800);
  await selectSection(section);
  await verify(`${name} before scrolling`, { outlined: false });
  await bringIntoView(section);
  await shot(name, { themes });
  if (pane) await shot(`pane-${name}`, { themes, area: 'pane' });
}

// ---- Wide: Phone on the canvas, the most room to share ----
await scene('wide-phone-split', { width: 1720, height: 940, size: 'Phone', section: home.split, pane: true });
await scene('wide-phone-text', { width: 1720, height: 940, size: 'Phone', section: home.text, themes: ['light'] });
// The grid holds whichever size the canvas shows at this width: Tablet pictured, then Desktop checked without a shot.
await scene('wide-tablet-split', { width: 1720, height: 940, size: 'Tablet', section: home.split, themes: ['light'] });
for (const size of ['Tablet', 'Desktop', 'Phone']) {
  await device(size).click();
  await pause(900);
  const arrangement = await win.locator('[data-testid="size-compare"]').getAttribute('data-arrangement');
  if (arrangement !== 'grid') throw new Error(`at 1720 with ${size} on the canvas the sizes are drawn as a ${arrangement}, not a grid`);
}
// ---- Standard: Tablet, then Desktop, on the canvas ----
await scene('std-tablet-split', { width: 1440, height: 900, size: 'Tablet', section: home.split, pane: true });
await scene('std-tablet-text', { width: 1440, height: 900, size: 'Tablet', section: home.text, themes: ['light'] });
await scene('std-desktop-split', { width: 1440, height: 900, size: 'Desktop', section: home.split, themes: ['light'] });
// ---- Compact, the Inspector still open ----
await scene('compact-tablet-split', { width: 1100, height: 700, size: 'Tablet', section: home.split });
await scene('compact-phone-text', { width: 1100, height: 700, size: 'Phone', section: home.text, themes: ['dark'] });

// ---- Preview: no size is being edited, nothing outlined ----
await windowSize(1440, 900);
await device('Tablet').click();
await pause(600);
await selectSection(home.split);
await mode('Preview').click();
await pause(800);
await bringIntoView(home.split);
await shot('std-preview', { themes: ['light'], outlined: false });
await mode('Edit').click();
await pause(800);

// ---- Keyboard focus on a size's control ----
await selectSection(home.split);
await bringIntoView(home.split);
await win.locator('.size-compare-card[data-size="desktop"] button').first().focus();
await win.keyboard.press('Shift+Tab');
await win.keyboard.press('Tab');
await pause(300);
const focused = await win.evaluate(() => !!document.activeElement?.closest('.size-compare-card[data-size="desktop"]'));
if (!focused) throw new Error('focus did not land on Desktop’s control; refusing to write');
await shot('pane-std-focus', { themes: ['light'], area: 'pane', keepPointer: true });

await app.close();
cleanup();

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`compare sizes capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
