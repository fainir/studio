// Design capture for the head of the Themes view on Welcome: its title, the ways to start that are no design, and the
// tools that find a design (the search, the kinds of site, the theme, the order and the count), as a fresh install sees
// them with the production catalogue (no theme installed yet), with a theme installed, and with the catalogue grown to
// the fifty themes it is planned to reach; at a laptop's window, the window's smallest size and a wide monitor, in light
// and dark, narrowed by every tool at once, with the theme list open, and scrolled so the tools are stuck over the
// designs. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] [DESIGN_MIRROR_CACHE=/abs/cache] \
//     node tests/e2e/design/themes-header.mjs
//
// The catalogue is the production one, mirrored into a signed fixture (tests/e2e/fixtures/mirror-catalogue.ts, the only
// step that reaches the network), as it is and grown with `--grow 50`. Drives the real (built) app and writes
// `{state}--{theme}.png` of the whole window. Each capture checks its state on screen after it settles, waits for the
// pictures in sight to be drawn, and throws rather than writing a wrong image.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('themes header capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'themes-header');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-themes-header');
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const LAPTOP = { width: 1440, height: 900 };
const WIDE = { width: 2560, height: 1440 };
const SMALLEST = { width: 1100, height: 700 }; // The window's minimum size.
const written = [];

/** The production catalogue mirrored into `name`, grown to `grow` themes when given. */
function mirror(name, grow) {
  const dir = join(WORK, name);
  const args = [
    join('node_modules', 'tsx', 'dist', 'cli.mjs'),
    '--tsconfig',
    'tsconfig.node.json',
    'tests/e2e/fixtures/mirror-catalogue.ts',
    dir
  ];
  if (grow) args.push('--grow', String(grow));
  if (process.env.DESIGN_MIRROR_CACHE) args.push('--cache', process.env.DESIGN_MIRROR_CACHE);
  const made = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 300000 });
  assert.equal(made.status, 0, `the catalogue is mirrored: ${made.error?.message ?? made.stderr}`);
  return dir;
}
const TODAY = mirror('catalogue-today');
const GROWN = mirror('catalogue-grown', 50);

/** One launch of the app, with its own capture helpers. */
async function session(name, env) {
  const { app, win, errors } = await launch(join(WORK, name), env, { viewport: LAPTOP });
  const cdp = await win.context().newCDPSession(win);
  const pause = (ms) => win.waitForTimeout(ms);
  const themes = win.locator('.themes-view');
  const body = themes.locator('.themes-body');

  async function setTheme(theme) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await pause(200);
  }

  /** Every picture in sight drawn, and no cover still loading in sight. */
  async function settle() {
    const deadline = Date.now() + 20000;
    for (;;) {
      const pending = await win.evaluate(() => {
        const inView = (el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
        };
        const imgs = [...document.querySelectorAll('img')].filter(inView).filter((i) => !i.complete || i.naturalWidth === 0);
        const spinners = [...document.querySelectorAll('.kit-cover > .spinner')].filter(inView);
        return imgs.length + spinners.length;
      });
      if (!pending) break;
      if (Date.now() > deadline) throw new Error(`${pending} pictures in sight never finished loading`);
      await pause(200);
    }
    await pause(250);
  }

  /** Capture the window in each theme; `check` must be on screen. */
  async function shot(state, check, { themes: schemes = BOTH, park = true } = {}) {
    for (const theme of schemes) {
      await setTheme(theme);
      if (park) {
        const { width, height } = win.viewportSize();
        await win.mouse.move(width - 4, height - 4);
      }
      await settle();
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
    await themes.locator('.design-grid .design-card').nth(5).waitFor({ timeout: 30000 });
  }
  async function resize(size) {
    await win.setViewportSize(size);
    await pause(400);
    await body.evaluate((el) => (el.scrollTop = 0));
    await pause(200);
  }
  const search = () => themes.getByRole('combobox', { name: 'Search theme designs' });
  await setTheme('light');
  return { app, win, errors, pause, themes, body, shot, openThemes, resize, search };
}

const KIND = 'Portfolio and creative work';
const THEME = 'Mullion';

/** Choose `name` in one of the finder's selects (GalleryFacet), by its button and then its option. */
async function choose(s, facet, name) {
  await s.themes.locator(`${facet} .option-select-button`).click();
  await s.pause(200);
  await s.win.getByRole('option', { name, exact: true }).click();
  await s.pause(400);
}

/** Narrow the designs to a kind of site and a theme that have designs together. */
async function narrow(s) {
  await choose(s, '.np-kind-facet', KIND);
  await choose(s, '.np-theme-facet', THEME);
}

// ---- Today's catalogue, no theme installed: what a fresh install opens on ----
{
  const s = await session('fresh', { SITEORIGIN_CATALOGUE_FIXTURE: TODAY, SITEORIGIN_SKIP_BUNDLED_PACKS: '1' });
  const { win, themes, body, shot, pause } = s;
  await win.locator('.welcome-hero').waitFor({ timeout: 30000 });
  await s.openThemes();
  await shot('head-fresh', '.themes-view .themes-head');

  // The theme files and downloads, in the menu beside the title.
  await themes.getByRole('button', { name: 'Manage themes' }).click();
  await pause(300);
  await shot('manage-menu', '[role="menu"]', { themes: LIGHT, park: false });
  await win.keyboard.press('Escape');
  await pause(200);

  // The kinds of site, each with how many designs it has.
  await themes.locator('.np-kind-facet .option-select-button').click();
  await pause(300);
  await shot('kind-list', '.np-facet-counts:not([hidden])', { themes: LIGHT, park: false });
  await win.keyboard.press('Escape');
  await pause(200);

  // Typing: the catalogue's tags that finish the words.
  await s.search().fill('wed');
  await pause(600);
  await shot('head-suggest', '.np-search-tags:not([hidden])', { themes: LIGHT, park: false });
  await s.search().fill('');
  await win.keyboard.press('Escape');
  await pause(400);

  // A search for one of the catalogue's many tags, the way most designs will be found once there are fifty themes.
  await s.search().fill('bakery');
  await pause(600);
  await themes.locator('.design-grid .design-card').first().waitFor();
  await shot('head-search', '.themes-view .themes-head', { themes: LIGHT });
  await s.search().fill('');
  await pause(600);

  // Narrowed by a kind of site and a theme together.
  await narrow(s);
  await themes.locator('.design-grid .design-card').first().waitFor();
  await shot('head-narrowed', '.themes-view .themes-head', { themes: LIGHT });

  // Narrowed to nothing, by a search on top of them.
  await s.search().fill('zzzz');
  await pause(600);
  await shot('head-no-match', '.themes-view .np-empty', { themes: LIGHT });
  await themes.getByRole('button', { name: 'Show all designs' }).click();
  await pause(400);

  // Scrolled: the tools stuck over the designs.
  await body.evaluate((el) => (el.scrollTop = 900));
  await pause(400);
  await shot('tools-stuck', '.themes-view .np-gallery-tools', { themes: BOTH });

  // The window's smallest size and a wide monitor.
  await s.resize(SMALLEST);
  await shot('head-smallest', '.themes-view .themes-head', { themes: LIGHT });
  await s.resize(WIDE);
  await shot('head-wide', '.themes-view .themes-head', { themes: LIGHT });
  await s.resize(LAPTOP);

  // New project's gallery, the same finder in a dialog, with no theme installed yet.
  await win.locator('.welcome-places').getByRole('button', { name: 'Home' }).click();
  await themes.waitFor({ state: 'detached' });
  await win
    .getByRole('button', { name: /^New project/ })
    .first()
    .click();
  const dialog = win.getByRole('dialog', { name: 'New project' });
  await dialog.locator('.design-grid .design-card').nth(5).waitFor({ timeout: 30000 });
  await shot('new-project', '[role="dialog"] .np-gallery-tools', { themes: LIGHT });

  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

// ---- Today's catalogue with a theme installed ----
{
  const s = await session('installed', { SITEORIGIN_CATALOGUE_FIXTURE: TODAY });
  const { win, shot } = s;
  await win.locator('.welcome-hero').waitFor({ timeout: 30000 });
  await s.openThemes();
  await shot('head-installed', '.themes-view .themes-head', { themes: LIGHT });
  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

// ---- Fifty themes: the size the catalogue is planned to reach ----
{
  const s = await session('grown', { SITEORIGIN_CATALOGUE_FIXTURE: GROWN, SITEORIGIN_SKIP_BUNDLED_PACKS: '1' });
  const { win, themes, shot, pause } = s;
  await win.locator('.welcome-hero').waitFor({ timeout: 30000 });
  await s.openThemes();
  await shot('head-grown', '.themes-view .themes-head', { themes: LIGHT });

  // The theme list open: fifty themes by name, with a search of its own.
  await themes.locator('.np-theme-facet .option-select-button').click();
  await pause(300);
  await shot('theme-list-grown', '.np-facet-counts:not([hidden])', { themes: BOTH, park: false });
  await win.keyboard.press('Escape');
  await pause(200);
  await s.resize(SMALLEST);
  await shot('head-grown-smallest', '.themes-view .themes-head', { themes: LIGHT });
  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
for (const p of written) if (!files.includes(p.slice(OUT.length + 1))) throw new Error(`missing ${p}`);
console.log(`themes header capture: ${written.length} images in ${OUT}`);
cleanup();
