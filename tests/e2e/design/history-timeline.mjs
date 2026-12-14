// Design capture for History's Changes as a timeline (#5941): where History stands, what an undo or redo from a row
// would take with it, and where things settle once it has. Opt-in only, never part of `npm run test:e2e`, and it never
// calls a provider:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/history-timeline.mjs
//
// The steps are real: a project is edited through the app's own calls with the labels of a grid experiment, and the
// list is stepped back eight changes with the pointer and forward five with the keyboard, into the middle of a run of
// repeated changes. A busy History (several days, the AI, guests, outside changes, long names, runs either side of where
// History stands) is shown by sending the project's snapshot through the channel the project reports on. Each capture
// checks its state is on screen and throws rather than write an image of anything else. Files are
// `{state}--{theme}.png`, cropped to the dialog with a margin of the window.
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('history timeline capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'history-timeline');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];

const { WORK, cleanup } = scratch('design-history-timeline');
const errors = [];
let app, win, history;
/** The app, launched afresh on a new project. The busy History has a launch of its own: once a step has been made from
 *  the list, a History sent through the project's channel no longer replaces the project's own. */
async function start(name) {
  const launched = await launch(WORK, {}, { viewport: { width: 1180, height: 760 } });
  ({ app, win } = launched);
  win.on('pageerror', (e) => errors.push(e));
  await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
  await win.emulateMedia({ reducedMotion: 'reduce' });
  history = win.getByRole('dialog', { name: 'History' });
  await createProject(win, { name, parentDir: join(WORK, 'sites'), starter: 'blank' });
}
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

/** The dialog with a margin of the window around it, so its edge and shadow read. */
async function clip() {
  const box = await win.locator('.modal').last().boundingBox();
  const size = win.viewportSize();
  const x = Math.max(0, Math.floor(box.x - 24));
  const y = Math.max(0, Math.floor(box.y - 24));
  return {
    x,
    y,
    width: Math.min(size.width - x, Math.ceil(box.width + 48)),
    height: Math.min(size.height - y, Math.ceil(box.height + 48))
  };
}

/** Capture History in each theme; `check` must be visible inside it. `hover` keeps the pointer where it is. */
async function shot(state, check, { themes = BOTH, hover = false } = {}) {
  await history.waitFor({ timeout: 30000 });
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    if (!hover) await win.mouse.move(4, 4);
    await pause(300);
    const target = typeof check === 'string' ? history.locator(check).first() : check;
    if (!(await target.isVisible().catch(() => false)))
      throw new Error(`"${state}" (${theme}): ${check} is not on screen; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, clip: await clip() });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
}

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
/** Show the project as `change` makes it, through the channel the project reports its snapshot on. Numbered past any
 *  change the project has sent, so the editor takes it as the newest copy rather than asking for the project again;
 *  the project's own changes after it are then not taken, so the busy History comes after the real steps. */
let shown = 1e9;
async function show(change, ready) {
  const s = await snapshot();
  const send = (next) =>
    app.evaluate(
      ({ BrowserWindow }, n) =>
        BrowserWindow.getAllWindows()[0].webContents.send('project:changed', {
          seq: n.seq,
          base: null,
          revision: n.snapshot.revision,
          snapshot: n.snapshot
        }),
      next
    );
  const next = { seq: ++shown, snapshot: change(s) };
  // Sent until the list shows it (`ready`): a copy of the project asked for before (after a step) can still arrive and
  // replace it.
  for (let k = 0; ; k++) {
    await send(next);
    await pause(700);
    if (await ready.isVisible().catch(() => false)) {
      await pause(600);
      if (await ready.isVisible().catch(() => false)) break;
    }
    if (k === 10) throw new Error('the shown History never replaced the project’s own');
  }
  await win.evaluate(() => document.querySelectorAll('.modal *').forEach((el) => el.scrollTop && (el.scrollTop = 0)));
  await pause(100);
}
const openHistory = async () => {
  await win.locator('.toolbar-project').click();
  await win.locator('[role="menu"]').waitFor();
  await win.locator('[role="menu"] [role^="menuitem"]', { hasText: 'Version history…' }).click();
  await history.waitFor();
  await pause(400);
  await history.getByRole('tab', { name: 'Changes' }).click();
  await pause(400);
};
const close = async () => {
  await win.keyboard.press('Escape');
  await history.waitFor({ state: 'detached' });
  await pause(150);
};
/** The row of History's entry `id`. */
const rowOf = (id) => history.locator(`.history-step[data-stop="${id}"]`);
/** Open the run whose name is `label`, if it is closed. */
async function openRun(label) {
  const toggle = history.locator('li.history-run', { hasText: label }).locator('.history-run-toggle').first();
  if (!(await toggle.count()))
    throw new Error(
      `no run named “${label}” in History: ${(
        await history
          .locator('.history-steps')
          .innerText()
          .catch(() => '(no list)')
      ).slice(0, 600)}`
    );
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
    await pause(250);
  }
}
/** Wait for a step chosen in the list to be said as made. */
const madeStep = (pattern) =>
  history.locator('[role="status"]', { hasText: pattern }).first().waitFor({ state: 'attached', timeout: 15000 });

// ---- A real project, edited as the issue's grid experiment was ----
await start('Harbour Lane Studio');
const pageId = (await snapshot()).state.site.pageOrder[0];
let n = 0;
const apply = async (label) => {
  const operations = [{ type: 'page.update', pageId, title: `Home ${++n}` }];
  const r = await win.evaluate(([o, l]) => window.builder.project.apply({ operations: o }, { label: l }), [operations, label]);
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error)}`);
  await pause(120);
};

// The real steps; `DESIGN_PART=busy` leaves them out, for a quick look at the busy History alone.
if (process.env.DESIGN_PART !== 'busy') {
  // A quiet History: a few changes, all made.
  for (const label of ['Change Primary color in Site styles', 'Edit heading “Calm, considered interiors” on Home', 'Add Gallery to Home'])
    await apply(label);
  await openHistory();
  await shot('quiet', '.history-step');
  await close();

  // The grid experiment, newest last: an entrance kept, then a layout and a grid tried out on top of it.
  for (const label of [
    'Remove scroll motion for Stack on Home',
    'Set entrance for Stack on Home',
    'Set layout for Stack on Home',
    'Set column sizes for Grid on Home',
    'Set row heights for Grid on Home',
    'Set named areas for Grid on Home',
    'Set named areas for Grid on Home',
    'Set named areas for Grid on Home',
    'Set grid area for Heading 2 on Home',
    'Set grid area for Text on Home'
  ])
    await apply(label);
  const entries = (await snapshot()).history.entries;
  if (entries.length !== 13) throw new Error(`expected 13 changes in History, found ${entries.length}`);
  const layout = entries.find((e) => e.label === 'Set layout for Stack on Home');
  const middle = entries.filter((e) => e.label === 'Set named areas for Grid on Home')[1];

  await openHistory();
  await shot('latest', '.history-step[aria-current="step"]');
  // The run of three opened, and the pointer on Set layout: what undoing eight would take.
  await openRun('Set named areas for Grid on Home');
  await rowOf(layout.id).hover();
  await shot('hover-undo8', rowOf(layout.id), { hover: true });
  // Chosen: eight changes undone, the entrance kept.
  await rowOf(layout.id).click();
  await madeStep(/Undid 8/);
  await pause(300);
  await shot('undone8', '.history-step[aria-current="step"]');
  // Forward five with the keyboard, into the middle of the run.
  await rowOf(layout.id).focus();
  for (let k = 0; k < 15; k++) {
    if ((await win.evaluate(() => document.activeElement?.getAttribute('data-stop'))) === middle.id) break;
    await win.keyboard.press('ArrowUp');
    await pause(60);
  }
  if ((await win.evaluate(() => document.activeElement?.getAttribute('data-stop'))) !== middle.id)
    throw new Error('the keyboard did not reach the middle change of the run');
  await shot('keys-redo5', rowOf(middle.id), { themes: ['light'] });
  await win.keyboard.press('Enter');
  await madeStep(/Redid 5/);
  await pause(300);
  await shot('partial', '.history-step[aria-current="step"]');
  // The same in a short window.
  await win.setViewportSize({ width: 1100, height: 600 });
  await pause(400);
  await shot('partial-short', '.history-step[aria-current="step"]', { themes: ['light'] });
  await win.setViewportSize({ width: 1180, height: 760 });
  await pause(300);
  // The run History stands in, closed: its row is where History stands, with the line above it.
  const toggle = history.locator('li.history-run', { hasText: 'Set named areas for Grid on Home' }).locator('.history-run-toggle').first();
  await toggle.click();
  await pause(250);
  await shot('partial-closed', '.history-step[aria-current="step"]', { themes: ['light'] });
  // Back to before every change: History stands before them all.
  const oldest = entries[0];
  await rowOf(oldest.id).scrollIntoViewIfNeeded();
  await rowOf(oldest.id).click();
  await madeStep(/Undid 10/);
  await history.locator('.history-start').scrollIntoViewIfNeeded();
  await pause(300);
  await shot('all-undone', '.history-start[aria-current="step"]', { themes: ['dark'] });
  await close();
}

await app.close();
await start('Harbour Lane Busy');

// ---- A busy History: two days, the AI, guests, outside changes, long names, runs either side of where it stands ----
const now = Date.now();
const M = 60e3;
const BUSY = [
  // [label, source, guest, count]
  ['Rewrite the About page introduction', 'ai', undefined, 1],
  ['Edit text on Our studio', 'user', 'Marama', 1],
  ['Set image focus for Image in Split hero on Hannah Wells', 'user', undefined, 6],
  ['Keep external change', 'system', undefined, 1],
  ['Make the pricing cards consistent and add a FAQ about parking and bookings on the Pricing page', 'ai', undefined, 1],
  ['Edit button “Book a consult” on Home', 'user', 'Tama', 1],
  ['Set named areas for Grid on Home', 'user', undefined, 4],
  ['Set grid area for Heading 2 on Home', 'user', undefined, 1],
  ['Set image focus for Image in Split hero on Hannah Wells', 'user', undefined, 5],
  ['Replace image in Hero on Home', 'user', undefined, 1],
  ['Set grid area for Text in the Services section with the long introduction on Home', 'user', undefined, 1]
];
function busy(s, undone) {
  const list = [];
  BUSY.forEach(([label, source, guestName, count], g) => {
    for (let k = 0; k < count; k++) list.push({ label, source, guestName, g, k });
  });
  const total = list.length;
  const out = list.map((e, i) => {
    // The first four groups were yesterday afternoon; the rest today, minutes apart, a run's changes seconds apart.
    const age = e.g < 4 ? 20 * 60 * M + (4 - e.g) * 25 * M - e.k * 20e3 : (total - i) * 3 * M - e.k * 15e3;
    return {
      id: `h_busy${i}`,
      label: e.label,
      source: e.source,
      time: new Date(now - age).toISOString(),
      revision: i + 1,
      applied: i < total - undone,
      ...(e.guestName ? { guestName: e.guestName } : {})
    };
  });
  return { ...s.history, canUndo: total - undone > 0, canRedo: undone > 0, entries: out };
}
await openHistory();
// Five undone: where History stands falls inside the run of five image-focus changes.
await show((s) => ({ ...s, history: busy(s, 5) }), history.locator('.history-step', { hasText: 'in the Services section' }).first());
await openRun('Set image focus');
await shot('busy', '.history-step[aria-current="step"]');
// The keyboard on an undone change: what redoing up to it would bring back.
const undoneRow = history.locator('.history-step[data-stop="h_busy21"]');
await history.locator('.history-step[tabindex="0"]').focus();
for (let k = 0; k < 12; k++) {
  if ((await win.evaluate(() => document.activeElement?.getAttribute('data-stop'))) === 'h_busy21') break;
  await win.keyboard.press('ArrowUp');
  await pause(60);
}
await shot('busy-keys-redo', undoneRow, { themes: ['light'] });
// Scrolled to yesterday: the AI, a guest, a change from outside the app, a run of six.
await win.mouse.move(4, 4);
await history.locator('.history-step', { hasText: 'Rewrite the About page' }).scrollIntoViewIfNeeded();
await pause(200);
await shot('busy-yesterday', history.locator('.history-step', { hasText: 'Keep external change' }), { themes: ['light'] });
await close();

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
const missing = written.filter((p) => !files.includes(p.slice(OUT.length + 1)));
if (missing.length) throw new Error(`not written: ${missing.join(', ')}`);
if (errors.length) console.log('page errors:', errors);
console.log(`history timeline capture: ${written.length} images in ${OUT}`);
await app.close();
cleanup();
