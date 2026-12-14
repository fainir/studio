// Design capture for the client handover (#2406, #5930), from the note its author writes to the client's first edit:
// Site settings' Project group as the author leaves the welcome, the welcome card as a client first opens the project
// (a two-line greeting and a multi-paragraph brief, with the design protected and unrestricted), and the editor the
// client lands in after Start editing. Opt-in only, never part of `npm run test:e2e`, and it never calls a provider:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/client-handover.mjs
//
// The note is written through the project's own `handover.update` operation (as an editable project copied from
// another computer carries it, so this computer has not seen it), Content mode through the editing-mode call Site
// settings makes, and the designer's last place on Home through the project's local workspace file, as a copied folder
// keeps it. The card is then met as a client meets it: by closing the project and opening it again. Each capture checks
// what it shows is on screen and throws rather than write an image of anything else. Files are `{state}--{theme}.png`.
import { mkdirSync, readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('client handover capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'client-handover');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
/** A laptop's window, and a short one (the issue's 1120 × 720). */
const LAPTOP = { width: 1280, height: 800 };
const SHORT = { width: 1120, height: 720 };
const GREETING = 'Welcome to Lark & Light, Mira!\nEverything is ready for the spring open weekend. Have a look around.';
const BRIEF = [
  'Welcome to Lark & Light, Mira!',
  '',
  'Start with Home. Click the headline to update it for the spring open weekend, then choose a wide photo of the new studio.',
  '',
  'On the About page, check the introductions with your team and update their portraits.',
  '',
  'Preview the site on phone and desktop before you publish. If you get stuck, contact the design team at studio@lark-light.example.'
].join('\n');
const started = Date.now();

const { WORK, cleanup } = scratch('design-client-handover');
const { app, win, errors } = await launch(WORK, {}, { viewport: LAPTOP });
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
await win.emulateMedia({ reducedMotion: 'reduce' });
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
/** The project's folder, as the app made it. */
let dir = null;

/** Capture the whole window in each theme; every `checks` selector must be visible. */
async function shot(state, checks, { themes = LIGHT, before } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await win.mouse.move(2, 2);
    if (before) await before();
    await pause(400);
    for (const check of [].concat(checks)) {
      const visible = await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false);
      if (!visible) {
        const failed = join(WORK, `failed-${state}-${theme}.png`);
        await win.screenshot({ path: failed }).catch(() => undefined);
        throw new Error(`"${state}" (${theme}): ${check} is not on screen; refusing to write (window: ${failed})`);
      }
    }
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
}

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
async function apply(operations, label) {
  const r = await win.evaluate(([o, l]) => window.builder.project.apply({ operations: o }, { label: l }), [operations, label]);
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error ?? r)}`);
  await pause(300);
}
async function contentMode(on) {
  const key = (await snapshot()).workspaceKey;
  const r = await win.evaluate(({ key, mode }) => window.builder.project.setEditingMode(key, mode), { key, mode: on ? 'content' : 'full' });
  if (!r?.ok) throw new Error(`setEditingMode: ${JSON.stringify(r)}`);
  await pause(400);
}

/** The Home section the designer last had selected: the gallery, as the issue found it. */
let home = null;
let gallery = null;

/**
 * Open the project as its client first does: this computer has never seen its note, and the designer's last place on
 * Home (the gallery) came with the folder. The welcome card greets them; `expectCard` false checks it doesn't.
 */
async function arrive(viewport, { expectCard = true } = {}) {
  const closed = await win.evaluate(() => window.builder.projects.close());
  if (!closed?.ok) throw new Error(`close: ${JSON.stringify(closed)}`);
  await win.waitForSelector('.welcome');
  await win.evaluate(() => localStorage.removeItem('handover-notes-seen'));
  const file = join(dir, '.siteorigin', 'workspace.json');
  mkdirSync(join(dir, '.siteorigin'), { recursive: true });
  const workspace = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  workspace.pagePlaces = {
    ...(workspace.pagePlaces ?? {}),
    [home]: { owner: { kind: 'page', id: home }, instancePath: [], nodeId: gallery }
  };
  workspace.pageId = home;
  writeFileSync(file, JSON.stringify(workspace, null, 2));
  await win.setViewportSize(viewport);
  const opened = await win.evaluate((d) => window.builder.projects.open(d), dir);
  if (!opened?.ok) throw new Error(`open: ${JSON.stringify(opened)}`);
  await win.waitForSelector('.editor');
  const frame = win.frameLocator('.frame-box iframe');
  await frame.locator('html[data-so-editing]').waitFor({ state: 'attached', timeout: 90000 });
  if (expectCard) await win.locator('.modal .handover-card').waitFor({ timeout: 20000 });
  await pause(1200);
}

async function startEditing() {
  await win.locator('.modal .handover-card').waitFor();
  await win
    .getByRole('button', { name: /^Start editing/ })
    .first()
    .click();
  await win.locator('.modal .handover-card').waitFor({ state: 'detached' });
  await pause(1500);
}

async function openProjectSettings(viewport) {
  await win.setViewportSize(viewport);
  await win.locator('[data-rail="site"]').first().click();
  await win.locator('.ssg-row[data-group="project"]').click();
  await win.locator('#project-handover').waitFor();
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(500);
}
const scrollToHandover = () =>
  win.evaluate(() => {
    const card = document.querySelector('#project-handover-title')?.closest('section, .ssv-card');
    card?.scrollIntoView({ block: 'start' });
    const scroller = card?.closest('.ssv-scroll, .site-settings-view, [data-scroll]');
    if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop - 16);
  });

try {
  await createProject(win, { name: 'Lark & Light Studio', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
  await pause(800);
  const first = await snapshot();
  dir = first.dir;
  const s = first.state;
  home = s.site.homePageId;
  gallery = s.pages[home].rootIds.find((id) => /gallery/i.test(s.components[s.pages[home].nodes[id]?.definitionId]?.componentId ?? ''));
  if (!gallery) throw new Error('Home has no gallery section to have been left selected');

  // ---- The author: Site settings › Project, the welcome being left, protected ----
  await apply([{ type: 'handover.update', note: BRIEF }], 'Capture handover note');
  await contentMode(true);
  await openProjectSettings(LAPTOP);
  await shot('author-settings', ['#project-handover'], { themes: BOTH, before: scrollToHandover });
  // The author judging the welcome they leave.
  await shot('author-preview', ['.modal .handover-card'], {
    before: async () => {
      if (
        !(await win
          .locator('.modal .handover-card')
          .isVisible()
          .catch(() => false))
      ) {
        await scrollToHandover();
        await win.locator('.brief-handover-show, [data-handover-preview]').first().click();
        await win.locator('.modal .handover-card').waitFor();
      }
    }
  });
  await win.keyboard.press('Escape');
  await win.locator('.modal .handover-card').waitFor({ state: 'detached' });
  // An empty note, as the author first finds the card.
  await apply([{ type: 'handover.update', note: '' }], 'Capture empty handover note');
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await shot('author-empty', ['#project-handover'], { before: scrollToHandover });
  // Typing a first note and previewing it straight away: the preview is ready while typing, and shows what was typed.
  await win.locator('#project-handover').click();
  await win.keyboard.type(GREETING.replace('\n', ' '));
  await shot('author-typed-preview', ['.modal .handover-card'], {
    before: async () => {
      if (
        await win
          .locator('.modal .handover-card')
          .isVisible()
          .catch(() => false)
      )
        return;
      await win.locator('.brief-handover-show').click();
      try {
        await win.locator('.modal .handover-card').waitFor({ timeout: 8000 });
      } catch {
        const failed = join(WORK, 'failed-typed-preview.png');
        await win.screenshot({ path: failed });
        const saved = (await snapshot()).state.handover;
        const field = await win.locator('#project-handover').inputValue();
        throw new Error(
          `no preview after typing (window: ${failed}; saved: ${JSON.stringify(saved)}; field: ${JSON.stringify(field)}; focus: ${await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))})`
        );
      }
      const text = await win.locator('.modal .handover-note').innerText();
      if (!text.includes('spring open weekend')) throw new Error(`the preview does not show the note just typed: ${text}`);
    }
  });
  await win.keyboard.press('Escape');
  await win.locator('.modal .handover-card').waitFor({ state: 'detached' });
  await win
    .locator('[data-rail="pages"]')
    .first()
    .click()
    .catch(() => undefined);
  await pause(400);

  // ---- The client: a two-line greeting, the design protected, a laptop window ----
  await apply([{ type: 'handover.update', note: GREETING }], 'Capture greeting');
  await arrive(LAPTOP);
  await shot('welcome-greeting', ['.modal .handover-card'], { themes: BOTH });

  // ---- A multi-paragraph brief, protected, the short window ----
  await win.keyboard.press('Escape');
  await apply([{ type: 'handover.update', note: BRIEF }], 'Capture brief');
  await arrive(SHORT);
  await shot('welcome-brief', ['.modal .handover-card'], { themes: BOTH });

  // ---- Start editing: the first editable page, protected ----
  await startEditing();
  await shot('first-edit', ['.editor'], { themes: BOTH });
  // ---- Read again later, from wherever the client is ----
  await shot('welcome-again', ['.modal .handover-card'], {
    before: async () => {
      if (
        await win
          .locator('.modal .handover-card')
          .isVisible()
          .catch(() => false)
      )
        return;
      await win.locator('.status-bar .welcome-note').click();
      await win.locator('.modal .handover-card').waitFor();
    }
  });
  await win.keyboard.press('Escape');
  await win.locator('.modal .handover-card').waitFor({ state: 'detached' });

  // ---- The same brief, the design unrestricted ----
  await contentMode(false);
  await arrive(SHORT);
  await shot('welcome-brief-open', ['.modal .handover-card']);
  await startEditing();
  await shot('first-edit-open', ['.editor']);
} finally {
  console.log(`\n${written.length} captures in ${OUT} (${Math.round((Date.now() - started) / 1000)}s)`);
  if (errors?.length) console.log('page errors:', errors.slice(0, 5));
  await app.close().catch(() => undefined);
  cleanup?.();
}
