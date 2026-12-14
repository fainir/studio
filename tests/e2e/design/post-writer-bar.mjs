// Post writer bar capture harness: drives the real (built) app through the top of the post writer, the bar that says
// where the post is and what it can do (its crumb, its status, Write and Live, Focus, Preview, Publish, more, Close) and
// the formatting toolbar under the title, at the window sizes people write at, with the Content list and the Inspector
// both open, then in Focus; and through Live writing, the post written on its own page (arriving, the caret in the
// headline, a word chosen in a subheading), with Preview in site as the way of only looking at it. One PNG per state.
// Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 DESIGN_CAPTURE_DIR=/abs/out node tests/e2e/design/post-writer-bar.mjs
//
// Each capture is verified after it settles; a state that did not render throws instead of writing a plausible-looking
// wrong image. Files are named `{state}--{theme}.png`; `bar-*` are the writer's top alone.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('post writer bar capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR;
if (!OUT) throw new Error('DESIGN_CAPTURE_DIR must name a folder outside the repository');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-bar-')));
const LAPTOP = { width: 1100, height: 700 };

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(LAPTOP);
await win.waitForSelector('.welcome');
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

async function until(check, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await pause(150);
  }
}

const writer = win.locator('.post-writer').first();
/**
 * Capture in each theme; `verify` must hold at the moment of capture. The whole window by default; `bar` for the
 * writer's top (its bar, any band and the page's first lines, `barHeight` tall).
 */
async function shot(state, verify, themes = ['light'], { moveMouse = true, bar = false, barHeight = 150 } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme });
    await pause(300);
    if (moveMouse) await win.mouse.move(4, 4);
    await pause(250);
    if (!(await verify().catch(() => false))) throw new Error(`state "${state}" (${theme}) did not render; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    if (bar) {
      const box = await writer.boundingBox();
      if (!box) throw new Error(`state "${state}": no writer to capture`);
      const shotOf = await win.screenshot({
        clip: { x: box.x, y: box.y, width: box.width, height: Math.min(barHeight, box.height) },
        scale: 'device'
      });
      const { writeFileSync } = await import('node:fs');
      writeFileSync(path, shotOf);
    } else await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light' });
  await pause(150);
}

const apply = (operations, label = 'Seed') =>
  win.evaluate(
    async ({ operations, label }) => {
      const r = await window.builder.project.apply({ operations }, { label });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r;
    },
    { operations, label }
  );
const snapshot = () => win.evaluate(() => window.builder.project.snapshot());

// ---- A project with a journal ----
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Fieldwork Journal', parentDir: dir, starter: 'business', sampleImages: true }),
  join(WORK, 'sites')
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 90000 });
await pause(1200);
await win.locator('.rail [aria-label="Content"]').click();
await win.locator('.post-writer [data-starter="posts"]').click();
await until(async () => !!(await snapshot()).state.collections.posts, 'the blog');
await apply([{ type: 'collection.update', collectionId: 'posts', name: 'Journal' }]).catch(() => {});

let s = await snapshot();
const picture = Object.entries(s.state.assets.assets).find(([, a]) => a?.kind === 'image')?.[0];
const BODY = [
  'A kitchen plan starts long before the catalogue. These are the questions we ask first, before a single cabinet is chosen.',
  '### How do you actually cook?',
  'Daily meals for one need different space from weekend cooking for ten. Be honest about which it is.',
  '### Who else is in the room?',
  'Homework, guests, the dog: a kitchen is rarely just for cooking. Plan where they will be.',
  '### Where does the light fall?',
  'Follow the sun through the day before you place the sink, and plan the lamps for the evenings.'
];
await apply([
  {
    type: 'entry.create',
    collectionId: 'posts',
    entryId: 'en_ready0001',
    title: 'Three decisions to make before you plan a kitchen',
    publishedAt: '2026-10-14',
    draft: false,
    authors: [{ credit: 'Hannah Wells' }],
    excerpt: 'Before choosing a single cabinet, settle how you cook, who else is in the room and where the light falls.',
    ...(picture ? { featuredImage: picture } : {}),
    body: BODY
  },
  {
    type: 'entry.create',
    collectionId: 'posts',
    entryId: 'en_draft0001',
    title: 'On site with Anika Morrell',
    publishedAt: '2026-11-25',
    draft: true,
    authors: [{ credit: 'Hannah Wells' }],
    body: ['The person behind the drawings for this season’s homes.']
  },
  {
    type: 'entry.create',
    collectionId: 'posts',
    entryId: 'en_long00001',
    title: 'What a proper survey of an old house should include before you sign anything, and who should do it',
    publishedAt: '2026-11-20',
    draft: true,
    authors: [{ credit: 'Hannah Wells' }],
    body: ['Most surveys tell you what you already know. A good one tells you what to fix first.']
  }
]);
await pause(800);

/** Open an entry in the writer, scrolled to its top. */
async function open(title) {
  const back = win.locator('.posts-panel .posts-back');
  if (await back.isVisible().catch(() => false)) {
    await back.click();
    await pause(400);
  }
  const pick = win.locator('.posts-panel [data-collection="posts"]').first();
  if (await pick.isVisible().catch(() => false)) await pick.click();
  await pause(400);
  const row = win.locator('.post-row', { hasText: title }).first();
  await ((await row.locator('.post-open').count()) ? row.locator('.post-open').first() : row).click();
  await until(async () => (await win.locator('.post-title-input').inputValue()) === title, `the writer to show “${title}”`);
  await win.locator('.post-scroll').evaluate((el) => (el.scrollTop = 0));
  await pause(500);
}
/** The Inspector shown beside the writer (the issue's layout: Content and Inspector both open). */
async function inspectorOpen() {
  const shown = await win
    .locator('.dock')
    .first()
    .isVisible()
    .catch(() => false);
  if (shown) return;
  const btn = win.locator('.rail-right [aria-label="Inspector"], [data-rail="inspector"]').first();
  if (await btn.isVisible().catch(() => false)) await btn.click();
  await pause(400);
}
/** Size the window so the writer is `target` px wide (the sidebars keep their widths). */
async function writerWidth(target, height = 760) {
  let w = target + 600;
  for (let i = 0; i < 6; i++) {
    await win.setViewportSize({ width: Math.round(w), height });
    await pause(350);
    const got = (await writer.boundingBox())?.width ?? 0;
    if (Math.abs(got - target) <= 1) return got;
    w += target - got;
  }
  return (await writer.boundingBox())?.width ?? 0;
}
const draftBar = async () =>
  (await win.locator('.post-bar [data-testid="post-publish"]').isVisible()) && (await win.locator('.post-tools').first().isVisible());
const readyBar = async () =>
  (await win.locator('.post-bar [data-testid="post-live"]').isVisible()) &&
  (await win.locator('.post-bar [data-testid="post-publish"]').count()) === 0;

// ---- The draft and the ready post at the laptop size, both panels open ----
await win.setViewportSize(LAPTOP);
await inspectorOpen();
await open('On site with Anika Morrell');
console.log('writer width at 1100:', (await writer.boundingBox())?.width);
await shot('draft-1100', draftBar, ['light', 'dark']);
await shot('bar-draft-1100', draftBar, ['light', 'dark'], { bar: true, barHeight: 190 });
await open('Three decisions to make before you plan a kitchen');
await shot('ready-1100', readyBar, ['light']);
await shot('bar-ready-1100', readyBar, ['light', 'dark'], { bar: true, barHeight: 190 });
await open('What a proper survey of an old house should include before you sign anything, and who should do it');
await shot('bar-long-1100', draftBar, ['light'], { bar: true, barHeight: 260 });
// The paper's tools that wait in More formatting while it is narrow, opened.
const moreTools = win.locator('.post-tools [data-tool="more"]');
if (await moreTools.isVisible().catch(() => false)) {
  await moreTools.click();
  await pause(400);
  await shot('more-formatting-1100', async () => await win.getByRole('menu').first().isVisible(), ['light'], { moveMouse: false });
  await win.keyboard.press('Escape');
  await pause(300);
}

// ---- Wider windows ----
await win.setViewportSize({ width: 1250, height: 800 });
await pause(500);
await open('On site with Anika Morrell');
await shot('draft-1250', draftBar, ['light']);
await win.setViewportSize({ width: 1440, height: 900 });
await pause(500);
await shot('draft-1440', draftBar, ['light']);
await open('Three decisions to make before you plan a kitchen');
await shot('bar-ready-1440', readyBar, ['light'], { bar: true, barHeight: 170 });

// ---- Either side of the writer's 700px breakpoint ----
await open('On site with Anika Morrell');
console.log('writer 710:', await writerWidth(710));
await shot('bar-draft-710', draftBar, ['light'], { bar: true, barHeight: 190 });
console.log('writer 690:', await writerWidth(690));
await shot('bar-draft-690', draftBar, ['light'], { bar: true, barHeight: 190 });
console.log('writer 640:', await writerWidth(640));
await shot('bar-draft-640', draftBar, ['dark'], { bar: true, barHeight: 190 });

// ---- Focus writing, at the laptop size ----
await win.setViewportSize(LAPTOP);
await pause(500);
const focusBtn = win.locator('.post-bar .post-focus-btn, .post-bar [aria-label="Focus writing"]').first();
await focusBtn.click();
await pause(600);
const focusing = async () => (await focusBtn.getAttribute('aria-pressed')) === 'true' && (await draftBar());
await shot('draft-focus-1100', focusing, ['light']);
// Keyboard focus on the bar, Focus writing still on: Tab from the title into the bar's controls.
await win.locator('.post-bar [data-testid="post-publish"]').focus();
await win.keyboard.press('Shift+Tab');
await win.keyboard.press('Tab');
await pause(200);
await shot(
  'bar-focus-ring-1100',
  () => win.evaluate(() => !!document.activeElement?.matches(':focus-visible') && !!document.activeElement.closest('.post-bar')),
  ['light'],
  { moveMouse: false, bar: true, barHeight: 120 }
);
await win.evaluate(() => document.activeElement?.blur());
await focusBtn.click();
await pause(600);

// ---- Live writing: the ready post on its own page ----
await open('Three decisions to make before you plan a kitchen');
const liveBtn = win.getByRole('radio', { name: 'Live writing' }).first();
const writeBtn = win.getByRole('radio', { name: 'Write', exact: true }).first();
await liveBtn.click();
const live = win.frameLocator('[data-testid="post-live-frame"] iframe');
const liveReady = async () =>
  (await win.locator('[data-testid="post-live-frame"]').isVisible()) &&
  (await win.locator('[data-testid="post-live-frame"]').getAttribute('aria-busy')) === null &&
  (await live.locator('h1').first().isVisible());
await until(liveReady, 'the Live page', 60000);
await pause(1500);
await shot('live-arrive-1100', liveReady, ['light', 'dark']);
// The caret in the headline.
await live.locator('h1').first().click();
await pause(700);
const typingTitle = async () => (await liveReady()) && (await live.locator('h1 [contenteditable], h1[contenteditable]').count()) > 0;
await shot('live-caret-1100', typingTitle, ['light'], { moveMouse: false });
await win.keyboard.press('Escape');
await pause(500);
// A word chosen in a subheading: the page's own formatting controls.
const sub = live.locator('h3', { hasText: 'Where does the light fall' }).first();
await sub.scrollIntoViewIfNeeded();
await pause(300);
await sub.dblclick({ position: { x: 30, y: 12 } });
await pause(900);
const toolbarShows = async () => (await liveReady()) && (await live.locator('[contenteditable]').count()) > 0;
await shot('live-select-1100', toolbarShows, ['light'], { moveMouse: false });
// Escape ends the edit; the keyboard comes back to the writer (a second Escape would close the post, #5233).
await win.keyboard.press('Escape');
await pause(500);
// From the keyboard: the strip's link to the excerpt puts the caret there.
const excerptLink = win.locator('[data-testid="post-live-note"] [data-live-field="excerpt"]');
if (await excerptLink.isVisible().catch(() => false)) {
  await excerptLink.focus();
  await win.keyboard.press('Enter');
  await pause(900);
  await shot('live-key-1100', async () => (await liveReady()) && (await live.locator('[contenteditable]').count()) > 0, ['light'], {
    moveMouse: false
  });
  await win.keyboard.press('Escape');
  await pause(500);
}
// Live in Focus.
await focusBtn.click();
await pause(800);
await shot('live-focus-1100', async () => (await liveReady()) && (await focusBtn.getAttribute('aria-pressed')) === 'true', ['light']);
await focusBtn.click();
await pause(600);
await writeBtn.click();
await pause(800);

// ---- Preview in site, the way of only looking at it ----
await win.locator('.post-bar .post-preview-btn').click();
const previewing = async () => await win.getByRole('button', { name: 'Back to writing' }).first().isVisible();
await until(previewing, 'the post’s preview', 60000);
await pause(1500);
await shot('preview-1100', previewing, ['light']);
await win.getByRole('button', { name: 'Back to writing' }).first().click();
await pause(800);

// ---- Live on a draft the layout shows less of: no excerpt or featured image yet ----
await open('On site with Anika Morrell');
await liveBtn.click();
await until(liveReady, 'the draft’s Live page', 60000);
await pause(1500);
await shot('live-missing-1100', liveReady, ['light']);
await writeBtn.click();
await pause(600);

if (errors.length) console.log('page errors:', errors.join('\n'));
await app.close();
rmSync(WORK, { recursive: true, force: true });
const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
console.log(`wrote ${written.length} captures; ${files.length} PNGs in ${OUT}`);
