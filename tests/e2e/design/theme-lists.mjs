// Design capture for the lists of theme designs, with the production catalogue's pictures: the Themes view's gallery
// (its top, scrolled under its tools, a card under the pointer and in its swipe through the page, a card focused, a
// kind of site chosen, the window's smallest and widest sizes), Welcome's designs on a first run and under a short list
// of projects, and New project's gallery, which shares the gallery's cards. Opt-in only, never part of
// `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] [DESIGN_MIRROR_CACHE=/abs/cache] \
//     node tests/e2e/design/theme-lists.mjs
//
// The catalogue is the production one, mirrored into a signed fixture (tests/e2e/fixtures/mirror-catalogue.ts, the
// only step that reaches the network). Drives the real (built) app and writes `{state}--{theme}.png` of the whole
// window. Each capture checks its state on screen after it settles, waits for the pictures in sight to be drawn, and
// throws rather than writing a wrong image.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('theme lists capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'theme-lists');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-theme-lists');
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const LAPTOP = { width: 1440, height: 900 };
const WIDE = { width: 2560, height: 1440 };
const SMALLEST = { width: 1100, height: 700 }; // The window's minimum size.
const written = [];

const CATALOGUE = (() => {
  const dir = join(WORK, 'catalogue');
  const args = [
    join('node_modules', 'tsx', 'dist', 'cli.mjs'),
    '--tsconfig',
    'tsconfig.node.json',
    'tests/e2e/fixtures/mirror-catalogue.ts',
    dir
  ];
  if (process.env.DESIGN_MIRROR_CACHE) args.push('--cache', process.env.DESIGN_MIRROR_CACHE);
  const made = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 600000 });
  assert.equal(made.status, 0, `the catalogue is mirrored: ${made.error?.message ?? made.stderr}`);
  return dir;
})();

const ago = (days) => Date.now() - days * 24 * 60 * 60 * 1000;
/** A short list of projects, so Welcome has room for its row of designs under them. */
const RECENTS = [
  { name: 'Harbour Lane Studio', dir: '/Users/sam/Sites/harbour-lane-studio', openedAt: ago(0.1) },
  { name: 'Northside Dental', dir: '/Users/sam/Sites/northside-dental', openedAt: ago(3) }
];

/** One launch of the app, with its own capture helpers. */
async function session(name, { recents = [] } = {}) {
  const { app, win, errors } = await launch(join(WORK, name), { SITEORIGIN_CATALOGUE_FIXTURE: CATALOGUE });
  const cdp = await win.context().newCDPSession(win);
  const pause = (ms) => win.waitForTimeout(ms);
  const themes = win.locator('.themes-view');

  await app.evaluate(({ ipcMain }, list) => {
    ipcMain.removeHandler('projects:recents');
    ipcMain.handle('projects:recents', () => list);
    ipcMain.removeHandler('projects:recentPicture');
    ipcMain.handle('projects:recentPicture', () => null);
  }, recents);
  await win.setViewportSize(LAPTOP);
  await win.reload();
  await win.waitForSelector('.welcome-main');

  async function setTheme(theme, motion = 'reduce') {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: motion });
    await pause(200);
  }

  /** Every picture in sight drawn, and no cover still loading in sight. */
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

  /** Capture the window in each theme; `check` must be on screen. */
  async function shot(state, check, { themes: schemes = LIGHT, park = true, motion = 'reduce', hold = 0 } = {}) {
    for (const theme of schemes) {
      await setTheme(theme, motion);
      if (park) {
        const { width, height } = win.viewportSize();
        await win.mouse.move(width - 4, height - 4);
      }
      await settle();
      if (hold) await pause(hold);
      if (
        !(await win
          .locator(check)
          .first()
          .isVisible()
          .catch(() => false))
      )
        throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
      const path = join(OUT, `${state}--${theme}.png`);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, ...win.viewportSize(), scale: 1 } });
      writeFileSync(path, Buffer.from(data, 'base64'));
      written.push(path);
      console.log('wrote', path);
    }
    await setTheme('light');
  }

  async function openThemes() {
    await win.locator('.welcome-side').getByRole('button', { name: 'Browse themes', exact: true }).click();
    await themes.waitFor();
    await win.waitForFunction(() => document.querySelector('.themes-view')?.getAttribute('data-step') === 'gallery');
  }
  const body = () => themes.locator('.themes-body');
  await setTheme('light');
  return { app, win, errors, cdp, pause, themes, shot, settle, setTheme, openThemes, body };
}

// ---- A first run: Welcome leads with the designs, and the Themes view has them all ----
{
  const s = await session('first');
  const { win, cdp, themes, shot, pause, body } = s;

  await win.locator('.welcome-hero .welcome-design').nth(5).waitFor({ timeout: 60000 });
  await shot('welcome-first', '.welcome-hero .welcome-design .kit-cover img', { themes: BOTH });
  await win.setViewportSize(WIDE);
  await pause(400);
  await shot('welcome-first-wide', '.welcome-hero .welcome-design .kit-cover img');
  await win.setViewportSize(LAPTOP);
  await pause(400);

  await s.openThemes();
  await themes.locator('.design-grid .design-card').nth(11).waitFor({ timeout: 60000 });
  await shot('gallery', '.themes-view .design-grid .design-card', { themes: BOTH });

  // Scrolled: the tools stuck over the designs, a row cut by them.
  await body().evaluate((el) => (el.scrollTop = 720));
  await pause(300);
  await shot('gallery-scrolled', '.themes-view .design-grid .design-card');
  await body().evaluate((el) => (el.scrollTop = 0));
  await pause(200);

  // A card under the pointer, its page swiping past.
  // Motion is allowed before the pointer arrives: a card under reduced motion never swipes.
  // A design of the catalogue's with a long Home: the installed theme's pictures have no whole page to swipe through.
  const hovered = themes.locator('.design-grid .design-card').filter({ hasText: 'Alder Thread' }).first();
  await hovered.scrollIntoViewIfNeeded();
  await s.setTheme('light', 'no-preference');
  await hovered.hover();
  await shot('gallery-hover', '.themes-view .design-card:hover', { park: false, motion: 'no-preference', hold: 1400 });

  // The swipe through a card's page, as a filmstrip: the card alone, at 2x, sampled from the moment the pointer
  // arrives, so the cue it draws and the rhythm of its strokes can be read frame by frame.
  await win.mouse.move(4, 4);
  await pause(600);
  await s.setTheme('light', 'no-preference');
  const box = await hovered.boundingBox();
  await hovered.hover();
  const start = Date.now();
  for (const at of [150, 450, 900, 1400, 2000, 2700, 3500, 4400]) {
    await pause(Math.max(0, at - (Date.now() - start)));
    // At the window's own pixels: a zoomed capture redraws the cover from its large source but only enlarges the
    // swipe's canvas, which would make the page look softer than anyone sees it.
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
    const path = join(OUT, `flick-${String(at).padStart(4, '0')}ms--light.png`);
    writeFileSync(path, Buffer.from(data, 'base64'));
    written.push(path);
  }
  console.log('wrote the flick strip');
  await win.mouse.move(4, 4);
  await s.setTheme('light');
  await body().evaluate((el) => (el.scrollTop = 0));
  await pause(200);

  // Keyboard: Tab from the search to the first design, so its ring is drawn.
  await themes.getByRole('searchbox', { name: 'Search theme designs' }).focus();
  for (let i = 0; i < 40; i++) {
    if (await win.evaluate(() => document.activeElement?.classList.contains('design-card'))) break;
    await win.keyboard.press('Tab');
  }
  await win.keyboard.press('Tab');
  await pause(150);
  await shot('gallery-focus', '.themes-view .design-card:focus-visible');

  // Narrowed to a kind of site, with the card's focus let go first so the capture shows the filter alone.
  await win.evaluate(() => document.activeElement?.blur());
  if (await themes.locator('.np-types-row[data-overflow]').count()) {
    const kind = themes.locator('.np-kind-field select');
    await kind.selectOption({ index: 2 });
    await pause(300);
    await shot('gallery-filtered', '.themes-view .np-kind-field');
    await kind.selectOption({ index: 0 });
  } else {
    await themes.locator('.np-types .np-type').nth(2).click();
    await pause(300);
    await shot('gallery-filtered', '.themes-view .np-type[aria-pressed="true"]');
    await themes.locator('.np-types .np-type').first().click();
  }
  await pause(200);

  // The window's smallest size and a wide monitor, with nothing focused.
  await win.evaluate(() => document.activeElement?.blur());
  await win.setViewportSize(SMALLEST);
  await pause(400);
  await body().evaluate((el) => (el.scrollTop = 0));
  await shot('gallery-narrow', '.themes-view .design-grid');
  await win.setViewportSize(WIDE);
  await pause(400);
  await body().evaluate((el) => (el.scrollTop = 0));
  await shot('gallery-wide', '.themes-view .design-grid');
  await win.setViewportSize(LAPTOP);

  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

// ---- With a short list of projects: Welcome's row of designs under them, and New project's gallery ----
{
  const s = await session('recent', { recents: RECENTS });
  const { win, shot, pause } = s;
  await win.locator('.recent-designs .welcome-design').nth(2).waitFor({ timeout: 60000 });
  await shot('welcome-recent', '.recent-designs .welcome-design .kit-cover img', { themes: BOTH });

  await win.locator('.welcome-action', { hasText: 'New project' }).click();
  await win.locator('.modal .design-grid .design-card').nth(5).waitFor({ timeout: 60000 });
  await pause(300);
  await shot('new-project-gallery', '.modal .design-grid .design-card');

  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
for (const p of written) if (!files.includes(p.slice(OUT.length + 1))) throw new Error(`missing ${p}`);
console.log(`theme lists capture: ${written.length} images in ${OUT}`);
cleanup();
