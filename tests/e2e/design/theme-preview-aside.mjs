// Design capture for the panel beside a theme design's stage in the Themes view (DesignPreview's aside): the design's
// styles, what it is, its theme with Install theme only, and the theme's other designs. A catalogue design whose theme
// downloads (Journal, nothing installed) beside the gallery it was opened from, with its default style and another chosen, a style and another design under
// the pointer, a style with keyboard focus, in light, dark and forced colors, in the narrowest window that keeps the
// panel beside the stage and folded under it a step narrower, and a design of an installed theme. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] [DESIGN_MIRROR_CACHE=/abs/cache] node tests/e2e/design/theme-preview-aside.mjs
//
// The catalogue is the production one, mirrored into a signed fixture and handed to the app through its own fixture
// seam (SITEORIGIN_CATALOGUE_FIXTURE), so the styles are pictured as people see them. Writes `{state}--{theme}.png`:
// the panel at twice the window's scale, and the whole window for context. Each capture checks its state on screen
// after its pictures are drawn and throws rather than writing a wrong image.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('theme preview aside capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'theme-preview-aside');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-theme-preview-aside');
const DESK = { width: 1920, height: 1200 };
const LAPTOP_HEIGHT = 956;
const DESIGN = process.env.DESIGN_PREVIEW_KIT ?? 'Journal';
const written = [];

const fixture = join(WORK, 'catalogue');
const mirrorArgs = [
  join('node_modules', 'tsx', 'dist', 'cli.mjs'),
  '--tsconfig',
  'tsconfig.node.json',
  'tests/e2e/fixtures/mirror-catalogue.ts',
  fixture
];
if (process.env.DESIGN_MIRROR_CACHE) mirrorArgs.push('--cache', process.env.DESIGN_MIRROR_CACHE);
const made = spawnSync(process.execPath, mirrorArgs, { encoding: 'utf8', timeout: 300000 });
assert.equal(made.status, 0, `the catalogue is mirrored: ${made.error?.message ?? made.stderr}`);

let app;
let win;
let errors;
let cdp;
const pause = (ms) => win.waitForTimeout(ms);
const ASIDE = '.themes-view[data-step="preview"] .np-preview[data-aside] .np-aside';

async function scheme(theme) {
  if (theme === 'forced') await win.emulateMedia({ colorScheme: 'light', forcedColors: 'active', reducedMotion: 'reduce' });
  else await win.emulateMedia({ colorScheme: theme, forcedColors: 'none', reducedMotion: 'reduce' });
  await pause(250);
}

/** Every picture in sight drawn. */
async function settle() {
  const deadline = Date.now() + 30000;
  for (;;) {
    const pending = await win.evaluate(() => {
      const inView = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      };
      const imgs = [...document.querySelectorAll('img')].filter(inView).filter((i) => !i.complete || i.naturalWidth === 0);
      const spinners = [...document.querySelectorAll('.kit-cover > .spinner, .kit-stage .spinner')].filter(inView);
      return imgs.length + spinners.length;
    });
    if (!pending) break;
    if (Date.now() > deadline) throw new Error(`${pending} pictures in sight never finished loading`);
    await pause(200);
  }
  await pause(300);
}

/** The pointer on the rail's empty middle, clear of the panel, the stage and every tooltip's trigger. */
async function park() {
  const { height } = win.viewportSize();
  await win.mouse.move(150, Math.round(height * 0.6));
  await pause(400);
}

/**
 * Capture `state` in each scheme: the panel beside the stage at scale 2 (its whole scrolled height when it scrolls,
 * by drawing it in parts), or `window` for the whole window at scale 1. `check` must be visible, and `expect` (run in
 * the page) true.
 */
async function shot(state, check, { schemes = ['light'], window = false, expect, parkFirst = true } = {}) {
  for (const theme of schemes) {
    await scheme(theme);
    if (parkFirst) await park();
    await settle();
    if (
      !(await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false))
    )
      throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    if (expect && !(await win.evaluate(expect))) throw new Error(`state "${state}" (${theme}) failed its check; refusing to write`);
    let clip;
    if (window) clip = { x: 0, y: 0, ...win.viewportSize(), scale: 1 };
    else {
      const box = await win.evaluate((sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }, ASIDE);
      clip = { ...box, scale: 2 };
    }
    const path = join(OUT, `${state}--${theme}.png`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
    writeFileSync(path, Buffer.from(data, 'base64'));
    written.push(path);
    console.log('wrote', path);
  }
  await scheme('light');
}

async function start(env, viewport) {
  ({ app, win, errors } = await launch(
    join(WORK, `app-${written.length}`),
    { SITEORIGIN_CATALOGUE_FIXTURE: fixture, ...env },
    { viewport }
  ));
  cdp = await win.context().newCDPSession(win);
  await win.locator('.welcome-main').waitFor({ timeout: 30000 });
  await scheme('light');
  // The AI finder folded to its strip, so the Themes pane has the room to keep the panel beside the stage.
  const hide = win.locator('.welcome').getByRole('button', { name: /^Hide the AI panel/ });
  if (await hide.count()) {
    await hide.first().click();
    await win.locator('.welcome-finder-strip').waitFor();
    // Focus left on the strip's Show button would keep its tooltip up over the panel.
    await win.evaluate(() => document.activeElement?.blur());
  }
}

/** `name`'s preview, from the gallery. */
async function openDesign(name, { installed = false } = {}) {
  await win.locator('.welcome-side').getByRole('button', { name: 'Browse themes', exact: true }).click();
  const themes = win.locator('.themes-view');
  await themes.getByRole('combobox', { name: 'Search theme designs' }).fill(name);
  let card = themes
    .locator('.design-grid .design-card')
    .filter({ has: win.locator('.design-name strong', { hasText: new RegExp(`^${name}$`) }) });
  if (installed) card = card.filter({ has: win.locator('.badge', { hasText: 'Installed' }) });
  await card.first().waitFor({ timeout: 60000 });
  await card.first().click();
  await win.locator(ASIDE).waitFor({ timeout: 30000 });
  await pause(1200);
}

const radios = () => win.locator(`${ASIDE} [role="radiogroup"] [role="radio"]`);
const checkedIs = (index) =>
  `(() => [...document.querySelectorAll('${ASIDE} [role="radiogroup"] [role="radio"]')].findIndex((r) => r.getAttribute('aria-checked') === 'true') === ${index})()`;

// ---- A catalogue design, nothing installed: the theme downloads with it, or installs on its own ----
await start({ SITEORIGIN_SKIP_BUNDLED_PACKS: '1' }, DESK);
// The gallery the panel's cards answer to: the design language they keep.
await win.locator('.welcome-side').getByRole('button', { name: 'Browse themes', exact: true }).click();
await win.locator('.themes-view .design-grid .design-card').nth(5).waitFor({ timeout: 60000 });
await shot('gallery', '.themes-view .design-grid .design-card', { window: true });
await openDesign(DESIGN);
assert.ok((await radios().count()) > 1, `${DESIGN} offers more than one style`);
await shot('aside-rest', ASIDE, { schemes: ['light', 'dark', 'forced'], expect: checkedIs(0) });
await shot('window-rest', ASIDE, { window: true, expect: checkedIs(0) });

// Another style chosen: the stage and the other designs drawn in it.
await radios().nth(1).click();
await pause(800);
await shot('aside-chosen', ASIDE, { schemes: ['light', 'dark'], expect: checkedIs(1) });
await shot('window-chosen', ASIDE, { window: true, expect: checkedIs(1) });

// A style under the pointer, beside the one chosen.
await radios().nth(2).hover();
await pause(300);
await shot('aside-hover-style', `${ASIDE} [role="radio"]:hover`, { parkFirst: false, expect: checkedIs(1) });

// Another design under the pointer.
const more = win.locator(`${ASIDE} .np-more [role="group"] > button, ${ASIDE} .np-more > button`);
if (await more.count()) {
  await more.first().hover();
  await pause(600);
  await shot('aside-hover-more', `${ASIDE} .np-more button:hover`, { parkFirst: false });
}

// Keyboard: focus in the styles, moved on with an arrow key, which chooses as it goes.
await radios().nth(1).focus();
await win.keyboard.press('ArrowDown');
await pause(600);
await shot('aside-keyed', `${ASIDE} [role="radio"]:focus-visible`, { schemes: ['light', 'dark'], expect: checkedIs(2) });
await radios().nth(0).click();
await pause(600);

// The narrowest window that keeps the panel beside the stage, a laptop's height: the panel at its narrowest, scrolled
// to its end when it scrolls.
let width = DESK.width;
for (;;) {
  await win.setViewportSize({ width: width - 20, height: LAPTOP_HEIGHT });
  await pause(300);
  if (!(await win.locator(ASIDE).count())) break;
  width -= 20;
}
await win.setViewportSize({ width, height: LAPTOP_HEIGHT });
await pause(800);
console.log(`narrowest window with the panel: ${width}px`);
await shot('aside-narrow', ASIDE, { expect: checkedIs(0) });
await win.evaluate((sel) => {
  const a = document.querySelector(sel);
  a.scrollTop = a.scrollHeight;
}, ASIDE);
await pause(300);
await shot('aside-narrow-end', ASIDE);
await shot('window-narrow', ASIDE, { window: true });

// A step narrower the panel folds under the stage as Design details, sharing the theme's other designs' cards.
await win.setViewportSize({ width: width - 40, height: LAPTOP_HEIGHT });
await pause(800);
await win.locator('.themes-view').getByRole('button', { name: 'Design details' }).click();
await pause(600);
await win.evaluate(() => {
  const d = document.querySelector('.themes-view .np-details[data-open]');
  d?.scrollIntoView({ block: 'end' });
});
await shot('details-folded', '.themes-view .np-details[data-open] .np-more-card', { window: true });
if (errors.length) throw new Error(`the page threw: ${errors.join('\n')}`);
await app.close();

// ---- A design of an installed theme (Foundation's development release), as Home's designs mostly are ----
await start({}, DESK);
await openDesign('Business', { installed: true });
await shot('aside-installed', ASIDE, { schemes: ['light', 'dark'] });
if (errors.length) throw new Error(`the page threw: ${errors.join('\n')}`);
await app.close();

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
for (const p of written) if (!files.includes(p.slice(OUT.length + 1))) throw new Error(`missing ${p}`);
console.log(`theme preview aside capture: ${written.length} images in ${OUT}`);
cleanup();
