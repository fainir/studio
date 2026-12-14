// Design capture harness for a container's motion in the Inspector (#5936): its entrance, its scroll motion, and
// Start, Midpoint and End in Preview. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/motion-controls.mjs
//
// It opens the business starter at 1280 × 800, adds a shallow Stack (a heading and a paragraph) at the foot of Home and
// a tall container holding a photo further up, and gives them motion through the app's edit seam
// (window.builder.project.apply). Inspector states are clipped to the dock; Preview states take the whole window, so
// the page and the Inspector show together. Each state is verified after it settles, and one that did not render throws
// instead of writing a wrong image. Files are `{state}--{theme}.png`.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { showRightPanel } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('motion controls design capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'motion-controls');
mkdirSync(OUT, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-motion-')));
const LIGHT = ['light'];
const BOTH = ['light', 'dark'];

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize({ width: 1280, height: 800 });
await win.waitForSelector('.welcome');
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
}

const inspector = win.locator('#dock-panel-inspect');

/**
 * Capture a state per theme. `check` must be visible at the moment of capture. `area` is `dock` (the Inspector, with
 * the motion field scrolled into view) or `window` (the page in the canvas beside the Inspector).
 */
async function shot(state, check, { themes = LIGHT, area = 'dock' } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    await win.mouse.move(640, 790);
    if (area === 'dock') await showMotion();
    await pause(350);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    if (area === 'dock') {
      const box = await win.locator('.dock').boundingBox();
      if (!box) throw new Error(`state "${state}": the dock is not on screen`);
      await win.screenshot({ path, clip: { x: Math.round(box.x) - 1, y: 0, width: 1280 - Math.round(box.x) + 1, height: 800 } });
    } else await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

/** The Inspector's motion, scrolled to the top of the dock's scroller with the end of what sits above it. */
async function showMotion() {
  const found = await win.evaluate(() => {
    const panel = document.querySelector('#dock-panel-inspect');
    if (!panel) return false;
    const own = panel.querySelector('[data-testid="motion"]');
    const entrance =
      own ??
      [...panel.querySelectorAll('select')]
        .find((s) => s.labels?.[0]?.textContent?.trim() === 'Entrance' || s.getAttribute('aria-label') === 'Entrance')
        ?.closest('.field');
    if (!entrance) return false;
    // The panel's own scroller: the nearest ancestor that scrolls, not merely one taller than it shows.
    let scroller = entrance.parentElement;
    while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight + 1))
      scroller = scroller.parentElement;
    if (!scroller) return true;
    // The whole field in view where it fits, with the bottom of what sits above it.
    const top = entrance.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTop += top - 40;
    return true;
  });
  if (!found) throw new Error('the Inspector shows no motion field');
}

/** Opens every closed section of the Inspector and the entrance's own options, so the motion field is drawn. */
async function openSections() {
  for (let i = 0; i < 8; i++) {
    const closed = inspector.locator('.section-head[aria-expanded="false"]');
    if (!(await closed.count())) break;
    await closed.first().click();
    await pause(120);
  }
  const more = inspector.locator('[data-testid="entrance-options"] > summary, [data-testid="entrance-options"] .disclosure-trigger');
  if ((await more.count()) && (await more.first().getAttribute('aria-expanded')) === 'false') await more.first().click();
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(200);
}

/** Drag the dock's edge to a width, and confirm it took. */
async function setDockWidth(width) {
  const box = await win.locator('.dock').boundingBox();
  if (Math.abs(box.width - width) <= 2) return;
  const handle = await win.locator('.seam.right .resizer').boundingBox();
  const y = handle.y + handle.height / 2;
  await win.mouse.move(handle.x + handle.width / 2, y);
  await win.mouse.down();
  await win.mouse.move(handle.x + handle.width / 2 + (box.width - width), y, { steps: 6 });
  await win.mouse.up();
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(300);
  const now = (await win.locator('.dock').boundingBox()).width;
  if (Math.abs(now - width) > 2) throw new Error(`dock is ${now}px wide, expected ${width}`);
}

// ---- The project ----
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Forma Editions', parentDir: dir, starter: 'business', sampleImages: true }),
  join(WORK, 'sites')
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 180000 });

const apply = (operations, label) =>
  win.evaluate(
    async ([operations, label]) => {
      const r = await window.builder.project.apply({ operations }, { label });
      if (!r.ok) throw new Error(`${label}: ${r.error?.message}`);
      return r.results;
    },
    [operations, label]
  );
const snap = () => win.evaluate(async () => (await window.builder.project.snapshot()).state);
const st0 = await snap();
const pageId = st0.site.homePageId;
const owner = { kind: 'page', id: pageId };
const roots = st0.pages[pageId].rootIds;
const photo = Object.values(st0.assets?.assets ?? {}).find((a) => a.kind === 'image');
if (!photo) throw new Error('the starter has no sample photo');

// A tall container with a photo, a few sections down, and a shallow Stack at the foot of the page.
const [{ nodeId: tall }] = await apply(
  [{ type: 'node.insert', owner, parentId: null, index: Math.min(3, roots.length), primitive: 'container' }],
  'Insert tall container'
);
await apply([{ type: 'node.insert', owner, parentId: tall, primitive: 'heading', text: 'The workshop at first light' }], 'Tall heading');
const [{ nodeId: pic }] = await apply([{ type: 'node.insert', owner, parentId: tall, primitive: 'image' }], 'Tall image');
await apply([{ type: 'node.setContent', owner, nodeId: pic, field: 'image', value: { assetId: photo.id, alt: 'The workshop' } }], 'Photo');
const [{ nodeId: box }] = await apply([{ type: 'node.insert', owner, parentId: null, primitive: 'container' }], 'Insert stack');
await apply([{ type: 'node.insert', owner, parentId: box, primitive: 'heading', text: 'A note every Friday' }], 'Heading');
await apply(
  [
    {
      type: 'node.insert',
      owner,
      parentId: box,
      primitive: 'paragraph',
      text: 'While the work is on: what was done, what comes next and anything that needs your say.'
    }
  ],
  'Paragraph'
);
await frame.getByText('A note every Friday', { exact: true }).waitFor();

const rail = win.locator('.rail [aria-label="Layers"]');
if ((await rail.getAttribute('aria-pressed')) !== 'true') await rail.click();
const mode = (name) => win.getByRole('radio', { name, exact: true }).first();
async function select(id) {
  if ((await mode('Edit').getAttribute('aria-checked')) !== 'true') {
    await mode('Edit').click();
    await pause(600);
  }
  const row = win.locator(`.layers-tree [data-node="${id}"]`);
  await row.waitFor();
  await row.click();
  await showRightPanel(win, 'inspect');
  await win.locator('.dock').waitFor();
  await inspector.waitFor();
  await openSections();
}
const motion = (id, m) => apply([{ type: 'node.setScrollMotion', owner, nodeId: id, motion: m }], 'Scroll motion');
const appear = (id, field, value) => apply([{ type: 'node.setContent', owner, nodeId: id, field, value }], 'Entrance');

/** Presses Start, Midpoint or End and waits for the Inspector to say what the page shows there. */
async function jump(point) {
  await inspector
    .getByRole('button', { name: new RegExp(`^${point}\\b`) })
    .first()
    .click();
  await win.waitForFunction(
    (p) =>
      [...document.querySelectorAll('#dock-panel-inspect [role="status"]')].some((s) =>
        new RegExp(`its ${p}`, 'i').test(s.textContent ?? '')
      ),
    point.toLowerCase(),
    { timeout: 20000 }
  );
  await pause(900);
}

// ---- The shallow Stack ----
await select(box);
await shot('none', '#dock-panel-inspect .field');

await appear(box, 'appear', 'fade');
await appear(box, 'appearDelay', 1);
await pause(500);
await openSections();
await shot('entrance-fade', '#dock-panel-inspect .field', { themes: BOTH });

await appear(box, 'appearDelay', null);
await appear(box, 'appear', null);
await motion(box, { preset: 'rise', distance: 24, start: 0, end: 80 });
await pause(500);
await shot('scroll-rise', '#dock-panel-inspect .field', { themes: BOTH });

const normal = (await win.locator('.dock').boundingBox()).width;
await setDockWidth(300);
await shot('scroll-rise-narrow', '#dock-panel-inspect .field');
await setDockWidth(Math.round(normal));

await jump('Midpoint');
await shot('preview-mid-shallow', '.frame-box iframe', { area: 'window', themes: BOTH });
await jump('Start');
await shot('preview-start-shallow', '.frame-box iframe', { area: 'window' });

await select(box);
await motion(box, { preset: 'fade', start: 10, end: 60 });
await pause(500);
await shot('scroll-fade', '#dock-panel-inspect .field');
await jump('Midpoint');
await shot('preview-mid-fade', '.frame-box iframe', { area: 'window' });

await select(box);
await motion(box, { preset: 'slide-left', distance: 40, start: 0, end: 80 });
await pause(500);
await shot('scroll-slide', '#dock-panel-inspect .field');

// Reduced motion, as the canvas previews it (View menu: Reduced motion): the jumps are off and say why.
await win.locator('.toolbar .zoom-btn').click();
await win.getByRole('menuitemcheckbox', { name: /Reduced motion/ }).click();
await pause(600);
await shot('scroll-reduced', '#dock-panel-inspect .field');
await win.locator('.toolbar .zoom-btn').click();
await win.getByRole('menuitemcheckbox', { name: /Reduced motion/ }).click();
await pause(400);

// ---- The tall container ----
await select(tall);
await motion(tall, { preset: 'rise', distance: 48, start: 0, end: 100 });
await pause(500);
await jump('Midpoint');
await shot('preview-mid-tall', '.frame-box iframe', { area: 'window' });

// ---- A starter section, following the site's motion style ----
await select(roots[1]);
await shot('section-inherited', '#dock-panel-inspect .field');

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
await app.close();
rmSync(WORK, { recursive: true, force: true });
if (errors.length) throw new Error(`page errors: ${errors.join('\n')}`);
const expected = written.length;
if (files.length < expected) throw new Error(`wrote ${expected} images but ${files.length} are in ${OUT}`);
console.log(`motion controls: ${expected} images in ${OUT}`);
