// Design capture for the header menu editor (#5926): the shared header's Navigation list in the Inspector, beside the
// Pages tree and the header on the canvas. A studio site of 12 pages, with Work, Process and About each holding a few
// more, its header menu nested the same way. It captures the menu at rest, a submenu link open at 1100 × 700, the
// menu after a submenu link moves (Own order, so the menu and Pages now differ), the menu following the page order, a
// mix of section and external links, and a three-link header. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/navigation-editor.mjs
//
// Every capture checks its state on screen after it settles and throws rather than writing a wrong image. Files are
// named `{state}--{theme}.png`: `-window` states are the whole window, the rest the Inspector column.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { showRightPanel } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('navigation editor capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'navigation-editor');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-nav-')));
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
let size = { width: 1440, height: 900 };

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(size);
await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const insp = win.locator('#dock-panel-inspect');
const list = insp.locator('[data-list="links"]');

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
}
async function resize(width, height) {
  size = { width, height };
  await win.setViewportSize(size);
  await pause(900);
}

/** The Inspector column, rail to rail, at the window's full height. */
async function inspectorClip() {
  const box = await win.locator('.dock').first().boundingBox();
  if (!box) throw new Error('no Inspector column to crop');
  return { x: Math.max(0, Math.round(box.x) - 8), y: 0, width: Math.round(box.width) + 8, height: size.height };
}

/** Capture a state; `check` must be visible at the moment of capture. */
async function shot(state, check, themes = BOTH, { window = false, keepPointer = false } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    if (!keepPointer) await win.mouse.move(size.width - 4, size.height - 4);
    await pause(250);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) {
      await win.screenshot({ path: join(OUT, `${state}--${theme}.failed.jpg`), type: 'jpeg' });
      throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    }
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, ...(window ? {} : { clip: await inspectorClip() }) });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

const apply = (operations, label) =>
  win.evaluate(
    async ([operations, label]) => {
      const r = await window.builder.project.apply({ operations, label });
      if (!r?.ok) throw new Error(`${label}: ${r?.error?.message ?? JSON.stringify(r).slice(0, 300)}`);
      return r.results;
    },
    [operations, label]
  );
const snapshot = () => win.evaluate(async () => (await window.builder.project.snapshot()).state);
async function clearNotices() {
  for (let i = 0; i < 10; i++) {
    const b = win.locator('.toasts .toast-dismiss').first();
    if (!(await b.isVisible().catch(() => false))) return;
    await b.click();
    await pause(120);
  }
}

// ---- A studio site of 12 pages: Work, Process and About each hold a few more ----
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Forma Editions', parentDir: dir, starter: 'business', sampleImages: true }),
  join(WORK, 'sites')
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 120000 });
await pause(1500);

let st = await snapshot();
const homeId = st.site.homePageId ?? st.site.pageOrder[0];
// The starter's other pages go, so Pages holds exactly the site the issue describes.
const others = st.site.pageOrder.filter((id) => id !== homeId);
for (const id of others) {
  try {
    await apply([{ type: 'page.remove', pageId: id, replacementPageId: homeId }], 'Delete starter page');
  } catch (e) {
    console.log('kept a starter page:', st.pages[id]?.title, String(e).slice(0, 120));
  }
}
const SITE = [
  ['Work', '/work/'],
  ['Residential', '/work/residential/'],
  ['Hospitality', '/work/hospitality/'],
  ['Conservation', '/work/conservation/'],
  ['Process', '/process/'],
  ['Consultations', '/process/consultations/'],
  ['Site visits', '/process/site-visits/'],
  ['About', '/about/'],
  ['Our team', '/about/our-team/'],
  ['Press and awards', '/about/press-and-awards/'],
  ['Contact', '/contact/']
];
const ids = { Home: homeId };
let afterId = homeId;
for (const [title, route] of SITE) {
  await apply([{ type: 'page.create', title, route, afterPageId: afterId, layoutId: 'intro' }], `Add ${title}`);
  st = await snapshot();
  ids[title] = Object.values(st.pages).find((p) => p.title === title)?.id;
  if (!ids[title]) throw new Error(`page ${title} was not made`);
  afterId = ids[title];
}
st = await snapshot();
console.log('pages:', st.site.pageOrder.map((id) => st.pages[id].title).join(', '));
const header = { kind: 'shell', id: 'header' };
const menuNode = st.site.shell.header.rootIds[0];
const page = (label, sub = false, link = label) => ({ label, link: { type: 'page', target: ids[link] }, sub });
const MENU = [
  page('Home'),
  page('Work'),
  page('Residential', true),
  page('Hospitality', true),
  page('Conservation', true),
  page('Process'),
  page('Consultations', true),
  page('Site visits', true),
  page('About'),
  page('Our team', true),
  page('Press and awards', true),
  page('Contact')
];
async function setMenu(items) {
  await apply([{ type: 'instance.setProp', owner: header, nodeId: menuNode, prop: 'links', value: [] }], 'Clear menu');
  for (const [i, item] of items.entries())
    await apply([{ type: 'instance.listInsert', owner: header, nodeId: menuNode, prop: 'links', index: i, item }], `Add ${item.label}`);
}
await setMenu(MENU);
await clearNotices();

// ---- Pages options > Edit header menu… lands on the Navigation list ----
async function editMenu() {
  if ((await win.locator('.rail [aria-label="Pages"]').getAttribute('aria-pressed')) !== 'true')
    await win.locator('.rail [aria-label="Pages"]').click();
  await pause(300);
  await win.locator('[aria-label="Pages options"]').first().click();
  await pause(300);
  await win.getByRole('menuitem', { name: /Edit header menu/ }).click();
  await list.waitFor();
  await pause(900);
}
await showRightPanel(win, 'inspect');
await editMenu();
await clearNotices();
const head = (name) => list.locator('.list-editor-head button.title', { hasText: new RegExp(`^\\s*${name}\\b`) }).first();
// The list from its top, the Order control included, just under the Inspector's sticky selection header.
const showTop = async () => {
  await list.evaluate((el) => {
    let s = el.parentElement;
    while (s && !(s.scrollHeight > s.clientHeight && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
    if (!s) return el.scrollIntoView({ block: 'start' });
    const headH = parseFloat(getComputedStyle(el).getPropertyValue('--insp-head-h')) || 180;
    s.scrollTop += el.getBoundingClientRect().top - s.getBoundingClientRect().top - headH + 24;
  });
  await pause(300);
};
const scrollTo = async (name) => {
  await head(name).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await pause(300);
};

// 1. At rest: the whole menu, beside Pages and the header, where Pages options > Edit header menu… leaves it.
await shot('menu-rest-window', '[data-list="links"] .list-editor-item', BOTH, { window: true });
await showTop();
await shot('menu-rest', '[data-list="links"] .list-editor-item', BOTH);

// 2. A submenu link open in a small window: what it is, where it goes, and which link it shows under.
await resize(1100, 700);
await head('Hospitality').click();
await pause(800);
await shot('child-open-1100-window', '[data-list="links"] .list-editor-item[data-open]', BOTH, { window: true });
// Scrolled down to its last setting: is its parent still in sight?
await list
  .locator('.list-editor-item[data-open] .list-editor-body')
  .evaluate((el) => el.lastElementChild?.scrollIntoView({ block: 'end' }));
await pause(400);
await shot('child-open-1100-end', '[data-list="links"] .list-editor-item[data-open]', LIGHT, { window: true });
await head('Hospitality').click();
await pause(400);
await resize(1440, 900);

// 3. Hospitality moved up in the menu, Own order: the menu and Pages now differ.
await scrollTo('Hospitality');
await list.getByRole('button', { name: 'Move Hospitality up', exact: true }).click();
await pause(1500);
// Where the move leaves it: the pointer still on the button it pressed, nothing scrolled for the picture.
// The pointer stays on the button it pressed, past a tooltip's delay: nothing may cover the result.
await pause(900);
await shot('moved-window', '[data-list="links"] .list-editor-item', BOTH, { window: true, keepPointer: true });
await shot('moved', '[data-list="links"] .list-editor-item', LIGHT, { keepPointer: true });

// 4. Following the page order: page links take Pages' order and have no moves of their own.
// Chosen with the Order select, as an author does: the menu is in another order, so the change is shown first.
const orderSelect = list.locator('.header-menu-order select');
await orderSelect.selectOption('follow');
await pause(600);
await win.getByRole('dialog').getByRole('button', { name: 'Follow page order', exact: true }).click();
await pause(1200);
await clearNotices();
await showTop();
await shot('follow', '[data-list="links"] .list-editor-item', BOTH);
await orderSelect.selectOption('own');
await pause(800);

// 5. A mix of page, section and external links.
// A section of Home that a link can jump to: its second section, given an ID as a section link gives one.
st = await snapshot();
const homeSection = st.pages[homeId].rootIds[1] ?? st.pages[homeId].rootIds[0];
const anchor = 'our-approach';
await apply(
  [{ type: 'node.setContent', owner: { kind: 'page', id: homeId }, nodeId: homeSection, field: 'anchor', value: anchor }],
  'Section ID'
);
const sectionLink = { label: 'Our approach', link: { type: 'page', target: homeId, anchor }, sub: true };
await setMenu([
  page('Home'),
  page('Work'),
  page('Hospitality', true),
  page('Residential', true),
  page('Process'),
  sectionLink,
  page('Site visits', true),
  { label: 'Journal', link: { type: 'url', target: 'https://journal.formaeditions.com' }, sub: false },
  { label: 'Instagram', link: { type: 'url', target: 'https://www.instagram.com/formaeditions', newTab: true }, sub: false },
  page('Contact')
]);
await pause(1200);
await clearNotices();
await showTop();
await shot('mixed', '[data-list="links"] .list-editor-item', BOTH);
// A section link moved with the keyboard: its destination line on the moved row's tint, and what its focused button says.
await list.getByRole('button', { name: 'Move Our approach down', exact: true }).focus();
await win.keyboard.press('Enter');
await pause(1500);
await shot('mixed-moved', '[data-list="links"] .list-editor-item[data-moved]', BOTH);
// The same menu with the canvas at Phone: the header as a phone shows it, beside the menu being edited.
await win.locator('.toolbar [role="radio"][aria-label="Phone"]').click();
await pause(1500);
await shot('mixed-phone-window', '[data-list="links"] .list-editor-item', LIGHT, { window: true });
await win.locator('.toolbar [role="radio"][aria-label="Desktop"]').click();
await pause(1000);

// 6. A three-link header.
await setMenu([page('Work'), page('About'), page('Contact')]);
await pause(1200);
await clearNotices();
await showTop();
await shot('three-link', '[data-list="links"] .list-editor-item', BOTH);
await shot('three-link-window', '[data-list="links"] .list-editor-item', LIGHT, { window: true });

await app.close();
rmSync(WORK, { recursive: true, force: true });
if (errors.length) console.log('page errors:', errors.join('\n'));
const onDisk = readdirSync(OUT).filter((f) => f.endsWith('.png'));
const missing = written.filter((p) => !onDisk.includes(p.split('/').pop()));
if (missing.length) throw new Error(`captures missing on disk: ${missing.join(', ')}`);
console.log(`DONE ${written.length} captures in ${OUT}`);
