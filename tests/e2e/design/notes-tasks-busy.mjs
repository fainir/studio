// Design capture harness for a busy Notes & tasks (#5781): the popover after a phone layout review, with five notes
// pinned to Home at phone width (one long enough that the task made from it carries the rest as its note), three tasks
// lined up for the AI, a task linked to a page with a supporting note, a short task, and one done. Tasks and Notes, wide
// (1440) and compact (1100), light and dark, at rest, scrolled, pointed at and while editing. Everything goes in through
// the popover's own controls, as an author adds it. Drives the real (built) app. Opt-in only, never part of
// `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 DESIGN_CAPTURE_DIR=/abs/out node tests/e2e/design/notes-tasks-busy.mjs
//
// Every capture is checked on screen after it settles; a state that did not render throws instead of writing a
// plausible-looking wrong image. Files are named `{state}--{theme}.png`.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('busy notes & tasks capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR;
if (!OUT) throw new Error('DESIGN_CAPTURE_DIR must name a folder outside the repository');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-notes-busy-')));
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const WIDE = { width: 1440, height: 900 };
const COMPACT = { width: 1100, height: 700 };

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(WIDE);
await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
win.setDefaultTimeout(15000);

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
}

/** The popover and the toolbar above it, at the window's right; or the whole window. */
function region(name) {
  const vp = win.viewportSize();
  if (name === 'window') return undefined;
  if (name === 'popover') return { x: vp.width - 680, y: 0, width: 680, height: Math.min(vp.height, 640) };
  throw new Error(`unknown region ${name}`);
}

/**
 * Capture a state; `check` must be visible at the moment of capture. `rest` takes focus off whatever has it (the
 * window keeps it), so a list at rest shows no field's focus.
 */
async function shot(state, check, { themes = BOTH, area = 'popover', rest = false, pointer = null } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    const vp = win.viewportSize();
    if (pointer) await win.mouse.move(pointer.x, pointer.y);
    else await win.mouse.move(24, vp.height - 120);
    if (rest)
      await win.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
    await win.evaluate(() => {
      for (const a of document.getAnimations()) if (a instanceof CSSTransition || a instanceof CSSAnimation) a.finish();
    });
    await pause(250);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, clip: region(area) });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

const trigger = win.locator('.toolbar .notes-btn');
const popover = win.locator('.notes-popover');
const openPopover = async () => {
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await popover.waitFor();
  await pause(400);
};
const view = async (name) => {
  await popover.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  await pause(300);
};
const note = async (text) => {
  const field = popover.getByRole('textbox', { name: 'New note' });
  await field.fill(text);
  await field.press('Enter');
  await win.waitForFunction((t) => [...document.querySelectorAll('.notes-popover .notes-body')].some((n) => n.textContent === t), text);
  await pause(250);
};
const task = async (text, { forAi = false } = {}) => {
  const field = popover.getByRole('textbox', { name: 'New task' });
  await field.fill(text);
  await field.press(forAi ? `${MOD}+Enter` : 'Enter');
  await win.waitForFunction((t) => [...document.querySelectorAll('.notes-popover .task-title')].some((n) => n.value === t), text);
  await pause(250);
};
const taskRow = (title) => popover.locator(`[data-task]:has(.task-check[aria-label$=": ${title}"])`);
const scrollList = async (sel, to) => {
  await win.evaluate(
    ([s, t]) => {
      const el = document.querySelector(s);
      if (el) el.scrollTop = t === 'end' ? el.scrollHeight : 0;
    },
    [sel, to]
  );
  await pause(250);
};

// ---- A business site, looked at on a phone ----
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Cape Town Creative', parentDir: dir, starter: 'business', sampleImages: false }),
  join(WORK, 'sites')
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 120000 });
await pause(2500);
await win
  .getByRole('radio', { name: /^Phone/ })
  .first()
  .click();
await pause(1200);

// ---- The review: five notes pinned to Home at phone width ----
const LONG_NOTE =
  'The architect signed off the new materials and the photos, but the credits are still pending. Before we publish the case study, check with the photographer about print and web usage, put the attribution on each image and keep the page private until we have written approval.';
await openPopover();
await view('Notes');
await note('Check that the last name stays together on the team page.');
await note('Could the button say ‘Discuss a project’? The consultation call is free.');
await note('Homepage photo approved. Use the wider crop on desktop.');
await note(
  'Update from the photographer: the interior photos have been withdrawn. Remove the gallery entirely and use the drawings instead.'
);
await note(LONG_NOTE);

// The long one, made a task for the AI: the first in its queue.
{
  const row = popover.locator('.notes-row').filter({ hasText: 'The architect signed off' });
  await row.hover();
  await row.getByRole('button', { name: /^Note actions/ }).click();
  await win.getByRole('menuitem', { name: 'Make a task for AI' }).click();
  await pause(600);
}

// ---- The tasks: two more for the AI, one linked with a note, one short, one done ----
await view('Tasks');
await popover.locator('.task.queued').first().waitFor();
await task('Check all consultation links on Home and Contact', { forAi: true });
await task('Write a short introduction for the Process page', { forAi: true });
// Linked to a page as it is added, then given a supporting note through its row's menu.
await popover.getByRole('textbox', { name: 'New task' }).fill('Confirm photographer and supplier credits');
await popover.getByRole('button', { name: /^Link the new task/ }).click();
await win.getByRole('menuitem').filter({ hasText: /About/ }).first().click();
await pause(300);
await popover.getByRole('textbox', { name: 'New task' }).press('Enter');
await win.waitForFunction(() =>
  [...document.querySelectorAll('.notes-popover .task-title')].some((n) => n.value === 'Confirm photographer and supplier credits')
);
await pause(250);
{
  const row = taskRow('Confirm photographer and supplier credits');
  await row.hover();
  await row.getByRole('button', { name: /^Task actions/ }).click();
  await win.getByRole('menuitem', { name: 'Add a note' }).click();
  const field = row.getByRole('textbox', { name: 'Note' });
  await field.waitFor();
  await pause(200);
  await field.fill('Get the final credit lines from the studio before publishing the project photos.');
  await field.press('Tab');
  await pause(400);
}
await task('Test the mobile contact form with a long surname');
await task('Swap the footer phone number for the studio’s own');
await taskRow('Swap the footer phone number for the studio’s own').locator('.task-check').click();
await popover.locator('.task.done').first().waitFor({ state: 'attached' });
await pause(600);
const counts = await popover.evaluate((el) => ({
  queued: el.querySelectorAll('.task.queued').length,
  todo: el.querySelectorAll('li[data-lane="todo"]').length,
  done: el.querySelectorAll('li[data-lane="done"]').length
}));
if (counts.queued !== 3 || counts.todo !== 2 || counts.done !== 1) throw new Error(`unexpected lanes ${JSON.stringify(counts)}`);

// ---- Wide: Tasks at rest, pointed at, scrolled to Done, a note being edited ----
await scrollList('.notes-popover .tasks-scroll', 'top');
await shot('tasks-rest-wide', '.notes-popover .task.queued', { rest: true });
{
  const row = taskRow('Test the mobile contact form with a long surname');
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  await shot('tasks-hover-wide', '.notes-popover .task:hover', { themes: LIGHT, pointer: { x: box.x + box.width / 2, y: box.y + 10 } });
}
await popover.locator('.tasks-done > summary').click();
await pause(300);
await scrollList('.notes-popover .tasks-scroll', 'end');
await shot('tasks-scrolled-wide', '.notes-popover .task.done', { rest: true });
{
  const field = taskRow('Confirm photographer and supplier credits').getByRole('textbox', { name: 'Note' });
  await field.click();
  await pause(200);
  await shot('tasks-edit-note-wide', '.notes-popover .task-note textarea:focus', { themes: LIGHT });
  await win.keyboard.press('Tab');
  await pause(200);
}
await scrollList('.notes-popover .tasks-scroll', 'top');

// ---- Wide: Notes at rest, and one being edited ----
await view('Notes');
await scrollList('.notes-popover .notes-scroll', 'top');
await shot('notes-rest-wide', '.notes-popover .notes-row', { rest: true });
{
  const row = popover.locator('.notes-row').filter({ hasText: 'Homepage photo approved' });
  await row.hover();
  await row.getByRole('button', { name: /^Note actions/ }).click();
  await win.getByRole('menuitem', { name: 'Edit note' }).click();
  await popover.getByRole('textbox', { name: 'Edit note' }).waitFor();
  await pause(400);
  await shot('notes-edit-wide', '.notes-popover .notes-edit textarea:focus', { themes: LIGHT });
  await popover.getByRole('textbox', { name: 'Edit note' }).press('Escape');
  await pause(300);
}

// ---- Compact: the whole window, Tasks and Notes at rest, scrolled, and a task's title being edited ----
await trigger.click();
await popover.waitFor({ state: 'detached' });
await win.setViewportSize(COMPACT);
await pause(1500);
await openPopover();
await view('Tasks');
await scrollList('.notes-popover .tasks-scroll', 'top');
await shot('tasks-rest-compact', '.notes-popover .task.queued', { area: 'window', rest: true });
// The author's own next task is whole above the footer at rest, not cut through its line (#5781).
{
  const list = await popover.locator('.tasks-scroll').boundingBox();
  const first = await popover.locator('.task:not(.queued) .task-check').first().boundingBox();
  if (!list || !first || first.y + first.height > list.y + list.height)
    throw new Error('the first To do task is cut off by the footer in the compact window');
}
// Done folds again when the window reopens: opened, as in the wide capture.
if ((await popover.locator('.tasks-done').getAttribute('open')) === null) await popover.locator('.tasks-done > summary').click();
await pause(300);
await scrollList('.notes-popover .tasks-scroll', 'end');
await shot('tasks-scrolled-compact', '.notes-popover .task.done', { area: 'window', rest: true });
await scrollList('.notes-popover .tasks-scroll', 'top');
{
  const title = popover.locator('.task.queued .task-title').first();
  await title.click();
  await title.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await pause(250);
  await shot('tasks-edit-title-compact', '.notes-popover .task-title:focus', { area: 'window' });
  await title.press('Escape');
  await pause(200);
}
await view('Notes');
await scrollList('.notes-popover .notes-scroll', 'top');
await shot('notes-rest-compact', '.notes-popover .notes-row', { area: 'window', rest: true });
await scrollList('.notes-popover .notes-scroll', 'end');
await shot('notes-scrolled-compact', '.notes-popover .notes-row', { area: 'window', rest: true, themes: LIGHT });
await scrollList('.notes-popover .notes-scroll', 'top');
await popover.getByRole('textbox', { name: 'New note' }).fill('The team photo crops the last row on phones.');
await shot('notes-typing-compact', '.notes-popover .notes-composer-submit', { area: 'window', themes: LIGHT });

await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`busy notes & tasks capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
