// Design capture for a saved version's pages in History (#5730): a page of a saved version at Phone and at Desktop, in
// a large and a small window, and the review of restoring it, from a single changed page to many removals. Opt-in
// only, never part of `npm run test:e2e`, and it never calls a provider:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/history-saved-pages.mjs
//
// A real project is edited and its versions are saved through the app's own calls, so every page shown is prepared
// by the preview server from the version's own documents. Each capture checks its state is on screen and throws
// rather than write an image of anything else. Files are `{state}--{window}--{theme}.png`, of the whole window.
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('history saved pages capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'history-saved-pages');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];
const WINDOWS = { wide: { width: 1440, height: 900 }, compact: { width: 1100, height: 700 } };

const { WORK, cleanup } = scratch('design-history-saved-pages');
const { app, win, errors } = await launch(WORK, {}, { viewport: WINDOWS.wide });
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
await win.emulateMedia({ reducedMotion: 'reduce' });
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const history = win.getByRole('dialog', { name: 'History' });

/** Capture the window in each theme; `check` must be visible inside History. */
async function shot(state, size, check, { themes = BOTH } = {}) {
  await history.waitFor({ timeout: 30000 });
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await win.mouse.move(4, 4);
    await pause(400);
    const target = typeof check === 'string' ? history.locator(check).first() : check;
    if (!(await target.isVisible().catch(() => false)))
      throw new Error(`"${state}" (${size}, ${theme}): ${check} is not on screen; refusing to write`);
    const path = join(OUT, `${state}--${size}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
}

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
const apply = async (operations, label) => {
  const r = await win.evaluate(([o, l]) => window.builder.project.apply({ operations: o }, { label: l }), [operations, label]);
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error)}`);
};
const saveVersion = async (name) => {
  const r = await win.evaluate(([n, k]) => window.builder.project.saveVersion(n, k), [name, (await snapshot()).workspaceKey]);
  if (!r.ok) throw new Error(`save ${name}: ${r.message}`);
};

// ---- A real project: a named client checkpoint, then many pages added and two pages changed ----
await createProject(win, { name: 'Moss & Tide Architecture', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
const first = await snapshot();
const order = first.state.site.pageOrder;
const titleOf = (s, id) => s.state.pages[id]?.title;
const homeId = order[0];
const aboutId = order.find((id) => /about/i.test(titleOf(first, id) ?? '')) ?? order[1];
const contactId = order.find((id) => /contact/i.test(titleOf(first, id) ?? '')) ?? order[order.length - 1];
// The app's own first version is the "starting" one; without one, it is saved here under that name.
let starting = first.versions?.list?.find((v) => v.auto)?.name;
if (!starting) {
  await saveVersion('Starting version');
  starting = 'Starting version';
}
const LONG = 'Approved by Ada after the winter photography and typography pass';
await saveVersion(LONG);
for (const title of [
  'Đà Nẵng',
  'اتصل بنا',
  'Architecture and environmental design',
  'Architecture and interior design',
  'Residential projects',
  'Small workplaces',
  'Journal',
  'Careers',
  'Press and awards'
])
  await apply([{ type: 'page.create', title }], 'Add page');
await apply([{ type: 'page.update', pageId: contactId, title: 'Contact the studio' }], 'Rename page');
await apply([{ type: 'page.update', pageId: homeId, title: 'Home page' }], 'Rename page');
const SINGLE = 'Before the About rename';
await saveVersion(SINGLE);
await apply([{ type: 'page.update', pageId: aboutId, title: 'About the studio' }], 'Rename page');
await pause(800);
console.log('versions:', (await snapshot()).versions.list.map((v) => v.name).join(' | '));

// ---- Getting there as the author does: the canvas size first, then History ----
async function size(name) {
  if (await history.isVisible().catch(() => false)) {
    await win.keyboard.press('Escape');
    await history.waitFor({ state: 'detached' });
  }
  await win.getByRole('radio', { name, exact: true }).click();
  await pause(500);
}
async function openVersions() {
  if (!(await history.isVisible().catch(() => false))) {
    await win.locator('.toolbar-project').click();
    await win.locator('[role="menu"]').waitFor();
    await win.locator('[role="menu"] [role^="menuitem"]', { hasText: 'Version history…' }).click();
    await history.waitFor();
  }
  await history.getByRole('tab', { name: 'Saved versions' }).click();
  await pause(300);
}
const ready = () => history.locator('.version-view-frame[data-state="ready"]').waitFor({ timeout: 60000 });
/** A version's pages, open on `page` (a title pattern) or its Home. */
async function view(versionName, page) {
  await openVersions();
  const back = history.getByRole('button', { name: 'All saved versions' });
  if (await back.isVisible().catch(() => false)) {
    await back.click();
    await pause(300);
  }
  await history.getByRole('button', { name: `View “${versionName}” as it was saved` }).click();
  await ready();
  if (page) {
    const select = history.locator('.version-view select, [data-testid="version-view"] select').first();
    const value = await select.evaluate((el, src) => {
      const re = new RegExp(src, 'i');
      return [...el.options].find((o) => re.test(o.textContent ?? ''))?.value ?? null;
    }, page.source);
    if (!value) throw new Error(`no page matching ${page} in “${versionName}”`);
    await select.selectOption(value);
    await pause(300);
    await ready();
  }
  await pause(900);
}
/** From a version's pages to what restoring it would change, as the author goes. */
async function review() {
  await history.getByTestId('view-restore').click();
  await history.getByRole('button', { name: /Restore this version/ }).waitFor();
  await history.getByTestId('version-review').locator('[data-testid="version-items"], ul, p').last().waitFor();
  await pause(900);
}
const FRAME = '[data-testid="version-view"] iframe';
const REVIEW = '[data-testid="version-review"]';

for (const [windowName, viewport] of Object.entries(WINDOWS)) {
  await win.setViewportSize(viewport);
  await pause(500);
  // Phone first, as in the issue: the narrowest page in the widest stage.
  await size('Phone');
  await view(starting);
  await shot('view-phone-home', windowName, FRAME);
  await view(LONG, /about/);
  await shot('view-phone-about-long-name', windowName, FRAME);
  // Many removals and two changed pages: the review the author reaches from the pages.
  await view(starting);
  await review();
  await shot('review-many', windowName, REVIEW);
  // One changed page.
  await view(SINGLE);
  await review();
  await shot('review-single', windowName, REVIEW, { themes: windowName === 'compact' ? BOTH : ['light'] });
  // Desktop.
  await size('Desktop');
  await view(starting);
  await shot('view-desktop-home', windowName, FRAME);
  await view(LONG, /about/);
  await shot('view-desktop-about-long-name', windowName, FRAME, { themes: windowName === 'compact' ? BOTH : ['light'] });
  await win.keyboard.press('Escape');
  await history.waitFor({ state: 'detached' });
}

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
const missing = written.filter((p) => !files.includes(p.slice(OUT.length + 1)));
if (missing.length) throw new Error(`not written: ${missing.join(', ')}`);
if (errors.length) console.log('page errors:', errors);
console.log(`history saved pages capture: ${written.length} images in ${OUT}`);
await app.close();
cleanup();
