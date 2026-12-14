// Design capture for App settings as a whole window (#5911): the frame, its navigation and every section, over an open
// project, at a compact and a large window, in light and dark. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/settings-frame.mjs
//
// Writes `{width}-{state}--{theme}.png` of the whole window, since the point is how the dialog sits in it. The visits it
// follows are the issue's: App settings from the App menu, then Downloads and Hosting; the keyboard reference opened with
// Cmd+/ and read to its end; the live relay setting found. A lookup in the reference is captured only where the reference
// can be searched. Each capture checks its state on screen after it settles and throws rather than write a wrong image.
// The forms inside each section (providers, hosting accounts) have captures of their own (settings.mjs, host-panels.mjs).
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseMenu, createProject, launch, openAppSettings } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('settings frame capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'settings-frame');
mkdirSync(OUT, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-settings-frame-')));
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const LARGE = { width: 1600, height: 960 };
const COMPACT = { width: 1100, height: 700 };

const { app, win, errors } = await launch(WORK, { OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }, { viewport: LARGE });
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
await createProject(win, { name: 'Lark & Light Studio', parentDir: WORK, starter: 'blank' });
await win.waitForTimeout(1200);

const pause = (ms) => win.waitForTimeout(ms);
const written = [];
let size = LARGE;
const dialog = () => win.getByRole('dialog').filter({ has: win.locator('.settings-body') });
// The open section's scroller, whatever wraps it.
const scroller = () => win.locator('.modal .settings-panel').filter({ visible: true }).first();

async function setSize(next) {
  size = next;
  await win.setViewportSize(next);
  await pause(400);
}

/** Capture the window; `check` is a function that throws unless the state is on screen, asked again in every theme. */
async function shot(state, check, themes = BOTH) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme });
    await win.mouse.move(2, size.height - 2);
    await pause(300);
    await check();
    const path = join(OUT, `${size.width}-${state}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light' });
}

const visible =
  (selector, what = selector) =>
  async () => {
    if (
      !(await win
        .locator(selector)
        .first()
        .isVisible()
        .catch(() => false))
    )
      throw new Error(`${what} is not on screen; refusing to write`);
  };
/** The section shown, by its tab, with content in its panel. */
const section = (name) => async () => {
  const tab = dialog().getByRole('tab', { name, exact: true });
  if ((await tab.getAttribute('aria-selected')) !== 'true') throw new Error(`${name} is not the open section`);
  const panel = win.locator(`#${await tab.getAttribute('aria-controls')}`);
  const text = (await panel.innerText().catch(() => '')).trim();
  // A spinner inside rendered content (a provider being checked) is part of the state; a panel that is only a spinner is not.
  if (text.length < 20) throw new Error(`${name} has not rendered its content`);
};

async function openFromMenu() {
  await openAppSettings(win);
  await pause(500);
}
async function choose(name) {
  await dialog().getByRole('tab', { name, exact: true }).click();
  await pause(600);
}
async function close() {
  await win.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  await pause(300);
}
/** Cmd+/ from the editor, as the issue's second visit did; Help › Keyboard Shortcuts if the press does not reach it. */
async function openReference() {
  await win
    .locator('.editor')
    .first()
    .click({ position: { x: 4, y: 4 } })
    .catch(() => undefined);
  await win.keyboard.press('Meta+/');
  const opened = await dialog()
    .waitFor({ timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (!opened) await chooseMenu(app, ['Help', 'Keyboard Shortcuts']);
  await dialog().waitFor();
  await pause(700);
}
const referenceLanding = async () => {
  const id = await win.evaluate(() => document.activeElement?.id ?? '');
  if (!/keyboard-shortcuts|shortcut/.test(id)) throw new Error(`Cmd+/ left focus on "${id}", not the reference`);
};
const searchField = () => dialog().getByRole('searchbox').first();

async function visits(themes) {
  // From the App menu: General, then the downloads and accounts this computer keeps.
  await openFromMenu();
  await shot('general', section('General'), themes);
  // The live relay, found in General and reached from the keyboard: its field focused with an address typed, so Save is
  // live and the field shows where focus is. The typing is cleared again before the next section.
  const relayField = dialog().locator('#settings-live-relay-input');
  await relayField.focus();
  await relayField.fill('https://relay.example.com');
  await pause(300);
  await shot('general-relay', visible('.modal .settings-relay', 'the live relay setting'), LIGHT);
  await relayField.fill('');
  await scroller().evaluate((el) => void (el.scrollTop = 0));
  await choose('Downloads');
  await dialog().locator('.download-row').first().waitFor({ timeout: 20000 });
  await pause(500);
  await shot('downloads', section('Downloads'), themes);
  await choose('Hosting');
  await dialog().locator('[data-testid="settings-hosting"]').waitFor();
  await shot('hosting', section('Hosting'), themes);
  await close();

  // From the keyboard: where Cmd+/ lands, then the far end of the reference, where the focus point keys are.
  await openReference();
  await shot('keys-landing', referenceLanding, themes);
  await scroller().evaluate((el) => void (el.scrollTop = el.scrollHeight));
  await pause(300);
  await shot('keys-end', visible('.modal .settings-shortcut-reference >> text=Image focus point', 'the last group'), LIGHT);
  // Three uses of the arrow keys, looked up, where the reference can be searched.
  if (await searchField().count()) {
    await searchField().fill('arrow');
    await pause(400);
    await shot('keys-search-arrow', visible('.modal .settings-shortcut-table', 'the matching shortcuts'), themes);
    await searchField().fill('zzqx');
    await pause(300);
    await shot(
      'keys-search-none',
      async () => {
        if (await win.locator('.modal .settings-shortcut-table').count()) throw new Error('a search for nothing still lists shortcuts');
      },
      LIGHT
    );
    await searchField().fill('');
  }
  await close();
}

// ---- Large window: every section ----
await visits(BOTH);
await openFromMenu();
for (const name of ['Themes', 'AI assistant', 'Dictation']) {
  await choose(name);
  await pause(400);
  await shot(name.toLowerCase().replace(/\s+/g, '-'), section(name), LIGHT);
}
await close();

// ---- Compact window ----
await setSize(COMPACT);
await visits(BOTH);

// ---- Zoomed: the compact window at 200%, which leaves a 550×350 view ----
await setSize({ width: 550, height: 350 });
await openFromMenu();
await shot('zoomed-general', section('General'), LIGHT);
await close();
await openReference();
await searchField().fill('arrow');
await pause(400);
await shot('zoomed-keys-arrow', visible('.modal .settings-shortcut-table', 'the matching shortcuts'), LIGHT);
await searchField().fill('');
await close();

await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`settings frame capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
