// Design capture harness for the Insert panel's section gallery (#5735): the tiles family by family, and the larger
// preview beside the panel for the sections people compare (the two heroes, Gallery and Carousel, the pricing
// layouts, the short sections), in a light and a dark editor over a light website, in a wide window and at laptop
// size, on a new Blank site and on a Business site with sample photographs. Opt-in only, never part of
// `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/insert-gallery.mjs
//
// Each capture is verified on screen after it settles; a state that did not render throws instead of writing a
// plausible-looking wrong image. Files are named `gallery-{state}--{theme}.png`. `page-N` states are the panel
// scrolled a screen at a time, so the whole gallery can be laid side by side.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('insert gallery capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'insert-gallery');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-gallery-')));
const THEMES = ['light', 'dark'];

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize({ width: 1440, height: 900 });
await win.waitForSelector('.welcome');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const panel = win.locator('.side-panel-view:not([hidden])');
const body = panel.locator('.panel-body');

await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(250);
}

/**
 * Pack thumbnails arrive over IPC and are measured after they load: wait until every tile on screen has its artwork
 * (or the picture it shows in place of artwork), so a capture never shows a loading stand-in.
 */
async function thumbnailsSettled(state) {
  const settled = await win
    .waitForFunction(
      () => {
        const view = document.querySelector('.side-panel-view:not([hidden])');
        if (!view) return true;
        const box = view.getBoundingClientRect();
        const onScreen = (el) => {
          const r = el.getBoundingClientRect();
          return r.bottom > box.top && r.top < box.bottom;
        };
        const tiles = [...view.querySelectorAll('.insert-tile.section, .insert-result .insert-thumb')].filter(onScreen);
        // A tile marks its picture's state; one without the mark (the code before #5735) is waiting while it shows a
        // bare sketch, since a sketch it chose over its artwork sits inside `.sparse`.
        const waiting = tiles.filter((t) =>
          t.querySelector('[data-thumb]')
            ? t.querySelector('[data-thumb="loading"]')
            : t.querySelector('.sketch') && !t.querySelector('.sparse')
        );
        const imgs = [...view.querySelectorAll('img')].filter(onScreen);
        const peekImgs = [...document.querySelectorAll('.insert-peek img')];
        return !waiting.length && [...imgs, ...peekImgs].every((i) => i.complete && i.naturalWidth > 0);
      },
      null,
      { timeout: 20000 }
    )
    .then(() => true)
    .catch(() => false);
  if (!settled) console.log(`note: "${state}" still shows a tile waiting for its thumbnail`);
  await pause(200);
}

/**
 * Capture a state; `check` must be visible at the moment of capture. `opts.full` takes the whole window, otherwise
 * the rail, the panel and a strip of canvas; `opts.wide` takes in the preview beside the panel. `opts.keepPointer`
 * leaves the mouse where it is.
 */
async function shot(state, check, themes = THEMES, opts = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    if (!opts.keepPointer) await win.mouse.move(900, 6);
    await pause(150);
    await thumbnailsSettled(state);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `gallery-${state}--${theme}.png`);
    if (opts.full) await win.screenshot({ path });
    else {
      const box = await win.locator('.side-panel').boundingBox();
      if (!box) throw new Error(`state "${state}": the side panel has no box; refusing to write`);
      const size = win.viewportSize();
      await win.screenshot({
        path,
        clip: { x: 0, y: 0, width: Math.round(box.x + box.width + (opts.wide ? 372 : 12)), height: size.height }
      });
    }
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

const openInsert = async () => {
  const b = win.locator('.rail [aria-label="Insert"]');
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  await pause(400);
};
const search = async (text) => {
  const input = panel.getByRole('searchbox').or(panel.locator('.search input')).first();
  await input.fill(text);
  await pause(400);
};
const clearSelection = async () => {
  await win.keyboard.press('Escape');
  await win.keyboard.press('Escape');
  await pause(300);
};
const scrollPanel = async (to) => {
  await body.evaluate((el, to) => el.scrollTo({ top: to === 'end' ? el.scrollHeight : to, behavior: 'instant' }), to);
  await pause(300);
};
/** Scroll so a group's heading sits at the top of the panel. */
const toGroup = async (name) => {
  const head = panel.locator('.insert-head', { hasText: name }).first();
  await head.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await pause(300);
};
const tile = (name) => panel.getByRole('button', { name, exact: true }).first();
/** Rest the pointer on a tile until its larger preview opens. */
const hover = async (name) => {
  await win.mouse.move(900, 6);
  await pause(250);
  const t = tile(name);
  await t.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await pause(200);
  await t.hover();
  await win.locator('.insert-peek').first().waitFor({ timeout: 5000 });
  await pause(600);
};

/** The whole gallery a screen at a time, from the top of the panel to its end. */
async function pages(prefix, themes) {
  await scrollPanel(0);
  const { scroll, view } = await body.evaluate((el) => ({ scroll: el.scrollHeight, view: el.clientHeight }));
  const step = Math.max(200, view - 40);
  // The section groups end before the basic elements and the column layouts: those are not this gallery.
  const end = await body.evaluate((el) => {
    const groups = [...el.querySelectorAll('.insert-group')].filter((g) => g.querySelector('.insert-tile.section'));
    const last = groups[groups.length - 1];
    return last ? last.offsetTop + last.offsetHeight : el.scrollHeight;
  });
  let n = 0;
  for (let top = 0; top < Math.min(scroll, end); top += step) {
    n++;
    await scrollPanel(top);
    await shot(`${prefix}-page-${n}`, '.insert-grid', themes);
  }
  await scrollPanel(0);
}

// ---- A new publication on Blank, no sample images ----
await createProject(win, { name: 'West Quay Press', parentDir: join(WORK, 'sites'), starter: 'blank', sampleImages: false });
await pause(1500);
await openInsert();
await clearSelection();

// The whole gallery, light and dark editor (the website stays light).
await pages('blank', THEMES);

// The choices the issue names: the two heroes, Gallery and Carousel, the short sections, the pricing layouts.
for (const [state, name, themes] of [
  ['hover-split-hero', 'Split hero', THEMES],
  ['hover-screenshot-hero', 'Screenshot hero', ['light']],
  ['hover-centered-hero', 'Centered hero', ['light']],
  ['hover-statistics', 'Statistics', ['light']],
  ['hover-logo-strip', 'Logo strip', ['light']],
  ['hover-gallery', 'Gallery', THEMES],
  ['hover-carousel', 'Carousel', ['light']],
  ['hover-video', 'Video', ['light']],
  ['hover-pricing', 'Pricing', ['light']],
  ['hover-pricing-toggle', 'Pricing with billing switch', ['dark']]
]) {
  await hover(name);
  await shot(state, '.insert-peek', themes, { keepPointer: true, wide: true });
}
await win.mouse.move(900, 6);
await pause(300);

// Keyboard: Down from search enters the first group; Right moves to the next tile, which opens its preview.
await scrollPanel(0);
await panel.locator('.search input').first().focus();
await win.keyboard.press('ArrowDown');
await win.keyboard.press('ArrowRight');
await pause(800);
await shot('keyboard', '.insert-peek', ['light'], { keepPointer: true, wide: true });
await win.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));

// Search results draw the same artwork small.
await search('gallery');
await pause(400);
await shot('search', '.insert-result', ['light']);
await search('hero');
await pause(400);
await shot('search-hero', '.insert-result', ['dark']);
await search('');

// Variants: each option of a section as its own tile.
await panel.locator('.insert-variants').click();
await pause(500);
await scrollPanel(0);
await shot('variants', '.insert-band', ['light']);
await panel.locator('.insert-variants').click();
await pause(300);

// ---- Laptop size ----
await win.setViewportSize({ width: 1280, height: 800 });
await pause(600);
await clearSelection();
await scrollPanel(0);
await shot('laptop-top', '.insert-grid', ['light']);
await toGroup('Media');
await shot('laptop-media', '.insert-grid', ['dark']);
await hover('Carousel');
await shot('laptop-hover-carousel', '.insert-peek', ['light'], { keepPointer: true, wide: true });
await win.mouse.move(900, 6);
await win.setViewportSize({ width: 1440, height: 900 });
await pause(600);

// ---- An established Business site with sample photographs ----
await createProject(win, { name: 'Moss and Tide', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
await win.getByText('Moss and Tide').first().waitFor({ timeout: 30000 });
await pause(1500);
await openInsert();
await clearSelection();
await toGroup('Media');
await shot('business-media', '.insert-grid', ['light']);
await hover('Gallery');
await shot('business-hover-gallery', '.insert-peek', ['light'], { keepPointer: true, wide: true });
await win.mouse.move(900, 6);

await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.startsWith('gallery-') && f.endsWith('.png')).length;
console.log(`insert gallery capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
