// Design capture for how Welcome starts a site from a design: the first run ("Make your first website") at a laptop's
// size, the window's smallest, a short laptop window and a wide monitor, its foot (the way to more designs and to a
// blank site), and Home once there are projects: one, whose card leads with the picture of the site as it was left (a
// desktop's picture and a tall one, from a tablet's frame, and none), a few, and a longer list, each with the designs
// that follow it. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] [DESIGN_MIRROR_CACHE=/abs/cache] \
//     node tests/e2e/design/welcome-start.mjs
//
// The catalogue is the production one, mirrored into a signed fixture (tests/e2e/fixtures/mirror-catalogue.ts, the only
// step that reaches the network), so the covers are the ones people see. The recent projects and the latest project's
// picture come from the main process's own handlers, the picture cut from one of the catalogue's covers. Writes
// `{state}--{theme}.png` of the whole window; each capture checks its state on screen after its pictures are drawn and
// throws rather than writing a wrong image.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('welcome start capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'welcome-start');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-welcome-start');
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const LAPTOP = { width: 1440, height: 900 };
const WIDE = { width: 2560, height: 1440 };
const SMALLEST = { width: 1100, height: 700 }; // The window's minimum size.
const SHORT_LAPTOP = { width: 1440, height: 820 }; // A laptop's window short of the screen: menu bar and Dock.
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

// The latest project's kept picture, as the app keeps one (a JPEG of the page's first screen), cut from the largest of
// catalogue's pictures (the largest, a whole page): the top of it at a desktop's screen, and at a tablet's, taller than
// it is wide.
const COVER = (() => {
  const images = join(CATALOGUE, 'images');
  const files = readdirSync(images).map((f) => join(images, f));
  return files.sort((a, b) => statSync(b).size - statSync(a).size)[0];
})();
const top = async (width, height) =>
  new Uint8Array(await sharp(COVER).resize({ width }).extract({ left: 0, top: 0, width, height }).jpeg().toBuffer());
const PICTURES = { desktop: await top(1440, 900), tablet: await top(820, 1180) };

const ago = (days) => Date.now() - days * 24 * 60 * 60 * 1000;
const PROJECTS = [
  { name: 'Harbour Lane Studio', dir: '/Users/sam/Sites/harbour-lane-studio', openedAt: ago(0.1) },
  { name: 'Northside Dental', dir: '/Users/sam/Sites/northside-dental', openedAt: ago(3) },
  { name: 'Kōwhai Garden Supplies', dir: '/Users/sam/Sites/kowhai-garden', openedAt: ago(9) },
  { name: 'Marlow & Finch Bakery', dir: '/Users/sam/Sites/marlow-finch', openedAt: ago(16) },
  { name: 'Ridgeback Physio', dir: '/Users/sam/Sites/ridgeback-physio', openedAt: ago(30) },
  { name: 'The Quiet Table', dir: '/Users/sam/Sites/quiet-table', openedAt: ago(45) }
];

/** One launch of the app with `recents` as its recent projects and `picture` as the latest's, and its capture helpers. */
async function session(name, env, recents = [], picture = null) {
  const { app, win, errors } = await launch(join(WORK, name), { SITEORIGIN_CATALOGUE_FIXTURE: CATALOGUE, ...env });
  const cdp = await win.context().newCDPSession(win);
  const pause = (ms) => win.waitForTimeout(ms);
  await app.evaluate(
    ({ ipcMain }, { list, bytes }) => {
      ipcMain.removeHandler('projects:recents');
      ipcMain.handle('projects:recents', () => list);
      ipcMain.removeHandler('projects:recentPicture');
      ipcMain.handle('projects:recentPicture', (_e, dir) =>
        bytes && dir === list[0]?.dir ? { token: 'capture', type: 'image/jpeg', bytes: new Uint8Array(bytes) } : null
      );
    },
    { list: recents, bytes: picture ? [...picture] : null }
  );

  async function setTheme(theme) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await pause(200);
  }
  /** A fresh renderer at `viewport`, so nothing carries over from the capture before. */
  async function fresh(viewport, ready) {
    await win.setViewportSize(viewport);
    await win.reload();
    await win.waitForSelector('.welcome-main');
    if (ready) await win.locator(ready).first().waitFor({ timeout: 30000 });
  }
  /** The pane scrolled to its end, wherever it scrolls. */
  async function toEnd() {
    await win.evaluate(() => {
      for (const el of document.querySelectorAll('.welcome-main, .welcome-main .recent-scroll')) el.scrollTop = el.scrollHeight;
    });
    await pause(400);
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
        const spinners = [...document.querySelectorAll('.kit-cover > .spinner')].filter(inView);
        return imgs.length + spinners.length;
      });
      if (!pending) break;
      if (Date.now() > deadline) throw new Error(`${pending} pictures in sight never finished loading`);
      await pause(200);
    }
    await pause(400);
  }
  /** The whole window in each theme; `check` must be on screen. */
  async function shot(state, check, themes = LIGHT) {
    for (const theme of themes) {
      await setTheme(theme);
      const { width, height } = win.viewportSize();
      await win.mouse.move(width - 4, height - 4);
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
  return { app, win, errors, fresh, shot, toEnd };
}

const FIRST_DESIGN = '.welcome-main .welcome-design .kit-cover img';
const FOOT = '.welcome-main .welcome-blank';

// ---- First run: the catalogue's designs, the way to the rest and to a blank site ----
{
  const s = await session('first', {});
  await s.fresh(LAPTOP, FIRST_DESIGN);
  await s.shot('first-laptop', FIRST_DESIGN, BOTH);
  await s.toEnd();
  await s.shot('first-laptop-end', FOOT, BOTH);
  await s.fresh(WIDE, FIRST_DESIGN);
  await s.shot('first-wide', FIRST_DESIGN, BOTH);
  await s.fresh(SMALLEST, FIRST_DESIGN);
  await s.shot('first-smallest', FIRST_DESIGN);
  await s.toEnd();
  await s.shot('first-smallest-end', FOOT);
  await s.fresh(SHORT_LAPTOP, FIRST_DESIGN);
  await s.shot('first-short', FIRST_DESIGN);
  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

// ---- One project, its card leading with the site's picture: a desktop's, a tablet's and none ----
for (const [state, picture] of [
  ['recent-one', PICTURES.desktop],
  ['recent-one-tall', PICTURES.tablet],
  ['recent-one-none', null]
]) {
  const s = await session(state, {}, PROJECTS.slice(0, 1), picture);
  await s.fresh(LAPTOP, '.recent-card');
  if (picture) await s.win.locator('.recent-preview.shot img').waitFor({ timeout: 15000 });
  await s.win.locator(FIRST_DESIGN).first().waitFor({ timeout: 30000 });
  const themes = state === 'recent-one' ? BOTH : LIGHT;
  await s.shot(state, '.recent-card', themes);
  if (state === 'recent-one') {
    await s.toEnd();
    await s.shot('recent-one-end', FOOT, BOTH);
    await s.fresh(WIDE, '.recent-preview.shot img');
    await s.win.locator(FIRST_DESIGN).first().waitFor({ timeout: 30000 });
    await s.shot('recent-one-wide', '.recent-card', BOTH);
    await s.fresh(SMALLEST, '.recent-preview.shot img');
    await s.shot('recent-one-smallest', '.recent-card');
  }
  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

// ---- A few projects, and a longer list ----
for (const [state, count] of [
  ['recent-few', 3],
  ['recent-many', 6]
]) {
  const s = await session(state, {}, PROJECTS.slice(0, count), PICTURES.desktop);
  await s.fresh(LAPTOP, '.recent-preview.shot img');
  await s.win.locator(FIRST_DESIGN).first().waitFor({ timeout: 30000 });
  await s.shot(state, '.recent-card');
  await s.toEnd();
  await s.shot(`${state}-end`, FOOT);
  if (s.errors.length) throw new Error(`the page threw: ${s.errors.join('\n')}`);
  await s.app.close();
}

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
for (const p of written) if (!files.includes(p.slice(OUT.length + 1))) throw new Error(`missing ${p}`);
console.log(`welcome start capture: ${written.length} images in ${OUT}`);
cleanup();
