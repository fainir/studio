// Design capture for the Command menu (⌘K) when one phrase can add, open or edit something (#6038). Opt-in only, never
// part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/command-menu-choices.mjs
//
// A museum site whose words repeat: "Plan your visit" is the Split hero's button on Home and School groups and the
// eyebrow of a "Visit and opening hours" section on both, and the project has a component of that name to insert. The
// same searches are typed on a page with the Split hero selected (where Enter can insert) and in the post writer (where
// it cannot), then walked with the arrow keys. Writes `{state}--{theme}.png`, cropped to the menu with a margin of the
// window behind it, at 1100 × 700 unless the state says `wide` (1440 × 900); `seq-*` are the keystrokes of one search,
// light only, for a sheet. Every capture checks its state on screen after it settles and throws rather than writing a
// wrong image.
import { _electron as electron } from 'playwright';
import { MOD, createProject } from '../harness.mjs';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('command menu choices capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'command-menu-choices');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-cmdk-choices-')));
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const SMALL = { width: 1100, height: 700 };
const WIDE = { width: 1440, height: 900 };

const app = await electron.launch({
  args: ['--force-device-scale-factor=2', '.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(WIDE);
await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const menu = win.locator('.cmdk');
const input = menu.locator('input');
const optionRows = menu.locator('[role="option"]');
const activeRow = menu.locator('[role="option"][aria-selected="true"]');
/** What the highlighted row says Enter does, drawn from its data (the option's text stays its name). */
const enterCue = () =>
  activeRow
    .locator('.cmdk-enter-text')
    .evaluate((el) => `${el.dataset.verb ?? ''}${el.dataset.rest ?? ''}`)
    .catch(() => '');

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(250);
}

async function setSize(size) {
  const now = win.viewportSize();
  if (now?.width === size.width && now?.height === size.height) return;
  await closeMenu();
  await win.setViewportSize(size);
  await pause(600);
}

async function closeMenu() {
  if (await menu.count()) {
    await win.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached', timeout: 10000 });
  }
}

/** Opens the menu fresh and types the query a key at a time, as an author does, so no state carries over. */
async function openMenu(query = '') {
  await closeMenu();
  await win.mouse.move(4, 4);
  await win.keyboard.press(`${MOD}+K`);
  await menu.waitFor({ timeout: 15000 });
  await input.waitFor({ timeout: 15000 });
  if (query) await input.pressSequentially(query, { delay: 30 });
  await settle();
}

/** Waits until the site's content has been searched for what is in the field (the list stops being busy). */
async function settle() {
  await menu.locator('[role="listbox"][aria-busy="false"]').waitFor({ timeout: 15000 });
  await pause(350);
}

async function arrow(n) {
  for (let i = 0; i < n; i++) await win.keyboard.press('ArrowDown');
  await pause(250);
}

/** The menu plus a margin of the window behind it, inside the viewport. */
async function menuClip() {
  const box = await menu.boundingBox();
  const view = win.viewportSize() ?? WIDE;
  const m = 24;
  const x = Math.max(0, Math.floor(box.x - m));
  const y = Math.max(0, Math.floor(box.y - m));
  return {
    x,
    y,
    width: Math.min(view.width - x, Math.ceil(box.width + m * 2)),
    height: Math.min(view.height - y, Math.ceil(box.height + m * 2))
  };
}

/**
 * Capture a state. `query` must be in the field, exactly one row highlighted, `expects` each in a visible row, `active`
 * in the highlighted row (its text, or a RegExp), and `enter`, when given, in what that row says Enter does. `full`
 * captures the whole window.
 */
async function shot(state, { query = '', expects = [], active = null, enter = null, themes = BOTH, full = false } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    await pause(150);
    if (!(await menu.isVisible())) throw new Error(`state "${state}" (${theme}): the menu is not open; refusing to write`);
    if ((await input.inputValue()) !== query)
      throw new Error(`state "${state}" (${theme}): field holds "${await input.inputValue()}", expected "${query}"`);
    if (!(await input.evaluate((el) => document.activeElement === el)))
      throw new Error(`state "${state}" (${theme}): focus left the field`);
    if (!(await optionRows.count())) throw new Error(`state "${state}" (${theme}): no results rendered`);
    if ((await activeRow.count()) !== 1) throw new Error(`state "${state}" (${theme}): wrong number of highlighted rows`);
    for (const text of expects)
      if (!(await optionRows.filter({ hasText: text }).first().isVisible()))
        throw new Error(`state "${state}" (${theme}): no visible row has "${text}"`);
    const activeText = (await activeRow.innerText()).replace(/\s+/g, ' ');
    if (active && !(active instanceof RegExp ? active.test(activeText) : activeText.includes(active)))
      throw new Error(`state "${state}" (${theme}): the highlighted row is "${activeText}", expected "${active}"`);
    if (
      !(await activeRow.evaluate((el) => {
        const list = el.closest('[role="listbox"]').getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return r.top >= list.top - 1 && r.bottom <= list.bottom + 1;
      }))
    )
      throw new Error(`state "${state}" (${theme}): the highlighted row is not in view`);
    // What Enter does is said on the row it runs, where the eye already is.
    if (enter && !(await enterCue()).includes(enter))
      throw new Error(`state "${state}" (${theme}): the highlighted row does not say Enter will "${enter}" (row: "${activeText}")`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, ...(full ? {} : { clip: await menuClip() }) });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

const apply = async (operations, label) => {
  const r = await win.evaluate(({ operations, label }) => window.builder.project.apply({ operations }, { label }), { operations, label });
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error ?? r)}`);
  return r;
};
const snapshot = () => win.evaluate(() => window.builder.project.snapshot());

// ---- Project: a small museum site whose words repeat across its pages ----
await createProject(win, { name: 'Lines & Light Museum', parentDir: join(WORK, 'sites'), starter: 'blank', sampleImages: false });
await pause(1000);
const home = { kind: 'page', id: (await snapshot()).state.site.homePageId };
const made = await apply([{ type: 'page.create', title: 'School groups', route: '/visit/schools/' }], 'Add School groups');
const schools = { kind: 'page', id: made.results[0].pageId };
// The project's own section of the same name, made from a whole section, so it goes after the selected one: what
// Insert offers for "visit". The page it was made on goes, and the component stays.
{
  const scratch = (await apply([{ type: 'page.create', title: 'Scratch', route: '/scratch/' }], 'Add scratch')).results[0].pageId;
  const owner = { kind: 'page', id: scratch };
  await apply([{ type: 'node.insert', owner, parentId: null, componentId: 'contact.details', newNodeId: 'n_scratch1' }], 'Add section');
  await apply(
    [{ type: 'component.createFromNode', owner, nodeId: 'n_scratch1', name: 'Visit and opening hours' }],
    'Create Visit and opening hours'
  );
  await apply([{ type: 'page.remove', pageId: scratch }], 'Remove scratch');
}
const setProps = (owner, nodeId, props) =>
  Object.entries(props).map(([prop, value]) => ({ type: 'instance.setProp', owner, nodeId, prop, value }));
for (const [owner, tag, hero, visit] of [
  [
    home,
    'home',
    {
      eyebrow: 'Pottery and ceramics',
      heading: 'A day at the wheel',
      lead: 'Two hundred years of potters of the Cape.',
      primaryLabel: 'Plan your visit',
      primaryLink: '/visit/schools/'
    },
    { eyebrow: 'Plan your visit', heading: 'Opening hours', lead: 'Admission is free. School visits are welcome by arrangement.' }
  ],
  [
    schools,
    'school',
    {
      eyebrow: 'For teachers',
      heading: 'A day at the wheel',
      lead: 'Follow a pot from a handful of clay to the kiln.',
      primaryLabel: 'Plan your visit',
      primaryLink: '/'
    },
    { eyebrow: 'Plan your visit', heading: 'Booking a class', lead: 'Classes of up to thirty, Tuesday to Friday mornings.' }
  ]
]) {
  const heroId = `n_hero${tag}`;
  const visitId = `n_visit${tag}`;
  await apply(
    [
      { type: 'node.insert', owner, parentId: null, index: 0, componentId: 'hero.split', newNodeId: heroId },
      ...setProps(owner, heroId, hero),
      { type: 'node.insert', owner, parentId: null, componentId: 'contact.details', newNodeId: visitId },
      ...setProps(owner, visitId, visit),
      { type: 'node.rename', owner, nodeId: visitId, name: 'Visit and opening hours' }
    ],
    `Fill ${tag}`
  );
}
// A journal with a post about getting there, for the writer.
await apply(
  [
    { type: 'collection.create', collectionId: 'posts' },
    ...[
      ['Directions', 'By train, bus or car, and where to park.', 'The museum is a short walk from the station. Buses stop at the gate.'],
      ['Evening ferries from the gallery', 'A new late service on Fridays.', 'Ferries now leave the gallery wharf until nine on Fridays.'],
      ['Café tables', 'Book a table before your class.', 'The café seats forty and takes bookings for groups.']
    ].map(([title, excerpt, body], i) => ({
      type: 'entry.create',
      collectionId: 'posts',
      entryId: `en_post${i}`,
      title,
      publishedAt: `2026-03-0${i + 1}`,
      excerpt,
      body: [body]
    }))
  ],
  'Start the journal'
);
await pause(1200);

/** School groups open on the canvas with its Split hero selected, from Layers, as an author picks it. */
async function selectSchoolsHero() {
  await closeMenu();
  const pages = win.locator('.rail [data-rail="pages"]');
  if ((await pages.getAttribute('aria-pressed')) !== 'true') await pages.click();
  await win.locator('.list-item', { hasText: 'School groups' }).first().click();
  await pause(800);
  const layers = win.locator('.rail [data-rail="layers"]');
  if ((await layers.getAttribute('aria-pressed')) !== 'true') await layers.click();
  await pause(400);
  // Checked where it counts: the insert's Enter says it goes after Split hero (see `enter` below).
  await win.locator('.layers-tree .list-item', { hasText: 'Split hero' }).first().click();
  await pause(600);
}

// ---- On the page: Split hero selected on School groups, where Enter on an insert puts it after the hero ----
await setSize(SMALL);
await selectSchoolsHero();

// The keystrokes of one search, light only, for a sheet: what leads, and what Enter would do, as the words grow.
{
  let typed = '';
  await openMenu();
  for (const [i, next] of ['v', 'is', 'it'].entries()) {
    await input.pressSequentially(next, { delay: 30 });
    typed += next;
    await settle();
    await shot(`seq-${i + 1}-${typed}`, { query: typed, themes: LIGHT });
  }
}

// 1. "visit": the first row would insert beside the selected hero; the same words are sections already on two pages.
await openMenu('visit');
await shot('page-visit', {
  query: 'visit',
  expects: ['School groups'],
  active: 'Visit and opening hours',
  enter: 'Insert after Split hero'
});

// 2. Down to the same name already on Home: Enter now shows it, nothing is added.
await openMenu('visit');
{
  const rows = (await optionRows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const at = rows.findIndex((t, i) => i > 0 && /^Visit and opening hours Home/.test(t));
  if (at < 0) throw new Error(`page-visit-site: no "Visit and opening hours" row on Home in ${JSON.stringify(rows)}`);
  await arrow(at);
}
await shot('page-visit-site', { query: 'visit', active: /Visit and opening hours.*Home/, enter: 'Show in editor' });

// 3. The whole phrase: four uses that differ only in where they are.
await openMenu('Plan your visit');
await shot('page-plan', { query: 'Plan your visit', active: 'Plan your visit' });

// 4. The third use, the School groups button, chosen with the arrows.
await openMenu('Plan your visit');
await arrow(2);
await shot('page-plan-third', { query: 'Plan your visit', active: /School groups.*Split hero.*Primary button label/ });

// 5. A post by its title: a draft entry, its badge before its name, opened by Enter.
await openMenu('directions');
await shot('page-entry', { query: 'directions', active: /Draft.*Directions|Directions/, enter: 'Open entry', themes: LIGHT });

// 6. The wider desktop, both searches.
await setSize(WIDE);
await selectSchoolsHero();
await openMenu('visit');
await shot('wide-visit', { query: 'visit', active: 'Visit and opening hours', enter: 'Insert after Split hero' });
await openMenu('Plan your visit');
await arrow(2);
await shot('wide-plan-third', { query: 'Plan your visit', active: /School groups.*Split hero.*Primary button label/, themes: LIGHT });

// ---- In the writer: a post open, where nothing can be inserted ----
await setSize(SMALL);
await closeMenu();
await win.locator('.rail [aria-label="Content"]').click();
await pause(500);
{
  // Content opens on the collection's list of entries; the post opens from its row there.
  const row = win.getByText('Directions', { exact: true }).first();
  await row.click({ timeout: 15000 }).catch(async (e) => {
    await win.screenshot({ path: join(OUT, '..', 'writer-debug.png') });
    throw e;
  });
  await win.locator('.post-title-input').waitFor({ timeout: 15000 });
  if ((await win.locator('.post-title-input').inputValue()) !== 'Directions') throw new Error('the writer is not showing Directions');
  await pause(600);
}

// 6. "visit" in the writer: it leads with Visitor text in Site settings, which opens a setting rather than changing a page.
await openMenu('visit');
await shot('writer-visit', { query: 'visit', active: 'Visitor text', enter: 'Open setting' });

// 7. Down the list to a use on a page: what Enter does changes again.
await openMenu('visit');
{
  const rows = (await optionRows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const at = rows.findIndex((t) => /^Plan your visit/.test(t));
  if (at < 0) throw new Error(`writer-visit-words: no "Plan your visit" row in ${JSON.stringify(rows)}`);
  await arrow(at);
}
await shot('writer-visit-words', { query: 'visit', active: 'Plan your visit', enter: 'Show in editor', themes: LIGHT });

// 8. The writer's whole window, so the menu's weight over it can be judged.
await openMenu('visit');
await shot('writer-context', { query: 'visit', active: 'Visitor text', themes: ['dark'], full: true });

await closeMenu();
await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`command menu choices capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
