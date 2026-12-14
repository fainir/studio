// Design capture for the first designs a first run shows on Welcome (#5807): whether Business, Studio and Journal read
// as three distinct starting points, with the design finder beside the pane and hidden, on either side of the grid's
// switch to two columns, in both appearances, and with a model ready (the finder's prompt in the hero). Opt-in only,
// never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/welcome-starting-designs.mjs
//
// Offline, as a fresh profile with the repository's Foundation release installed: an automated launch loads the
// committed release and, with no fixture named, no catalogue, so the designs are Foundation's own and pictured by the
// covers the release carries. The recent list is answered empty. Writes `{state}--{theme}.png` of the whole window (or
// a clip); each capture checks its state on screen after its pictures are drawn and throws rather than writing a wrong
// image, and the run checks every file it said it wrote is there.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, scratch } from '../harness.mjs';
import { MockOpenAIServer } from '../../unit/mock-openai-server.ts';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('welcome starting designs capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'welcome-starting-designs');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-welcome-starting-designs');
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const SMALLEST = { width: 1100, height: 700 }; // The window's minimum size: the finder a strip at the edge.
const SMALL_LAPTOP = { width: 1280, height: 800 }; // The finder beside the pane: the grid's two-column side.
const LAPTOP_SHORT = { width: 1366, height: 768 }; // The finder beside the pane: the grid's three-column side.
const LAPTOP = { width: 1440, height: 900 };
const MONITOR = { width: 1920, height: 1080 };
const HERO = '.welcome-hero';
const CARD = '.welcome-hero .welcome-design';
const BLANK = '.welcome-hero .welcome-blank';
const written = [];

const server = await new MockOpenAIServer().start();
const { app, win, errors } = await launch(join(WORK, 'app'), {});
const cdp = await win.context().newCDPSession(win);
const pause = (ms) => win.waitForTimeout(ms);

await app.evaluate(({ ipcMain }) => {
  const swap = (channel, fn) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, fn);
  };
  swap('projects:recents', () => []);
  swap('projects:recentPicture', () => null);
});
const settingsAsInstalled = await win.evaluate(() => window.builder.app.getSettings());

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await pause(250);
}

/** Every picture in sight drawn, and no place still kept for a design. */
async function settle() {
  const deadline = Date.now() + 30000;
  for (;;) {
    const pending = await win.evaluate(() => {
      const inView = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      };
      const imgs = [...document.querySelectorAll('img')].filter(inView).filter((i) => !i.complete || i.naturalWidth === 0);
      const places = [...document.querySelectorAll('.kit-cover > .spinner, .welcome-design-place, .sheet-shot:empty')].filter(inView);
      return imgs.length + places.length;
    });
    if (!pending) break;
    if (Date.now() > deadline) throw new Error(`${pending} pictures in sight never finished loading`);
    await pause(200);
  }
  await pause(400);
}

/** A fresh renderer at `viewport`, the finder shown or hidden, so nothing carries over from the capture before. */
async function fresh(viewport, { finderHidden = false } = {}) {
  await win.setViewportSize(viewport);
  await win.evaluate((hidden) => {
    if (hidden) localStorage.setItem('siteorigin.welcome.finderHidden', '1');
    else localStorage.removeItem('siteorigin.welcome.finderHidden');
  }, finderHidden);
  await win.reload();
  await win.waitForSelector('.welcome-main');
  await win.locator(CARD).first().waitFor({ timeout: 30000 });
  await win.mouse.move(viewport.width - 4, viewport.height - 4);
  await setTheme('light');
}

/** The window (or `clip`'s element) in each theme; `check` must be on screen, with all three designs. */
async function shot(state, check, { themes = LIGHT, clip, check3 = true } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    await settle();
    if (
      !(await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false))
    )
      throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const cards = check3 ? await win.locator(CARD).count() : 3;
    if (cards < 3) throw new Error(`state "${state}" (${theme}) shows ${cards} designs, not Foundation's three; refusing to write`);
    const view = win.viewportSize();
    // A clip keeps 12px round its element, so a focus ring drawn outside it is in the picture.
    const at = clip && (await win.locator(clip).first().boundingBox());
    const box = at
      ? { x: Math.max(0, at.x - 12), y: Math.max(0, at.y - 12), width: Math.min(view.width, at.width + 24), height: at.height + 24 }
      : { x: 0, y: 0, ...view };
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
    const path = join(OUT, `${state}--${theme}.png`);
    writeFileSync(path, Buffer.from(data, 'base64'));
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

// ---- A new install, as it opens (AI not set up): the finder a strip, then beside the pane, then hidden ----
await fresh(SMALLEST);
await shot('compact', HERO, { themes: BOTH });
await fresh(SMALL_LAPTOP);
await shot('laptop-finder', HERO, { themes: BOTH });
await fresh(SMALL_LAPTOP, { finderHidden: true });
await shot('laptop-hidden', HERO);
await fresh(LAPTOP_SHORT);
await shot('laptop-short-finder', HERO);
await fresh(LAPTOP);
await shot('wide-finder', HERO, { themes: BOTH });
await fresh(LAPTOP, { finderHidden: true });
await shot('wide-hidden', HERO);
await fresh(MONITOR);
await shot('monitor-finder', HERO);

// ---- A card reached from the keyboard, and the way to a blank site under the designs ----
await fresh(LAPTOP);
const first = win.locator(CARD).first();
await first.focus();
await win.keyboard.press('Shift+Tab');
await win.keyboard.press('Tab');
await pause(200);
assert.ok(await first.evaluate((el) => el.matches(':focus-visible')), 'a design card shows keyboard focus');
await shot('card-focus', CARD, { clip: '.welcome-hero .welcome-design-grid' });
await fresh(SMALLEST);
await shot('compact-blank', BLANK, { clip: HERO });

// ---- A card opens its design's preview on the page its picture shows ----
await fresh(LAPTOP);
await win.locator(CARD).filter({ hasText: 'Studio' }).first().click();
await win.locator('.themes-bar').first().waitFor({ timeout: 30000 });
await pause(600);
const pageShown = await win.evaluate(() =>
  [...document.querySelectorAll('select')].map((s) => s.selectedOptions[0]?.textContent?.trim()).filter(Boolean)
);
console.log('preview pages chosen:', pageShown);
await shot('studio-preview', '.themes-bar', { check3: false });

// ---- With a model ready: the finder's prompt in the hero, the finder hidden ----
await win.evaluate(
  (baseURL) =>
    window.builder.app.setSettings({
      appearance: 'system',
      ai: { provider: 'local', models: { local: 'test-model' }, local: { baseURL, allowRemote: false, toolMode: 'native' } }
    }),
  server.baseURL
);
await fresh(LAPTOP, { finderHidden: true });
await shot('ai-hidden', '.hero-finder', { themes: BOTH });
await win.evaluate((s) => window.builder.app.setSettings({ ai: s.ai }), settingsAsInstalled);

await app.close();
await server.stop();
cleanup();

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
const missing = written.filter((p) => !files.includes(p.split('/').pop()));
if (missing.length || errors.length) {
  console.error('missing:', missing, 'renderer errors:', errors);
  process.exit(1);
}
console.log(`welcome starting designs capture: ${written.length} images in ${OUT}`);
