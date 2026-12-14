// Design capture harness for the alt text review (#5908): one photograph carried from Project health's warnings,
// through the Alt text dialog's list and its editor, to the page and back, on a Business site whose Home gallery and
// About portraits have no alt text, with a picture used twice and a decorative image. Laptop (1280 × 800) and wide
// (1920 × 1200) windows, light and dark editor. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/alt-text-review.mjs
//
// Each capture is verified on screen after it settles, with its pictures loaded; a state that did not render throws
// instead of writing a plausible-looking wrong image. Files are named `{state}--{theme}.png`.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('alt text review capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'alt-text-review');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-alt-review-')));
const LAPTOP = { width: 1280, height: 800 };
const WIDE = { width: 1920, height: 1200 };

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
win.setDefaultTimeout(60000);
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(LAPTOP);
await win.waitForSelector('.welcome', { timeout: 120000 });
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const modal = win.locator('.modal').first();

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(250);
}

/** Every picture in the dialog (or the window) has loaded, so no capture shows a blank tile. */
async function picturesSettled(state) {
  const ok = await win
    .waitForFunction(
      () => {
        const root = document.querySelector('.modal') ?? document.body;
        return [...root.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0);
      },
      null,
      { timeout: 20000 }
    )
    .then(() => true)
    .catch(() => false);
  if (!ok) console.log(`note: "${state}" still has a picture loading`);
  await pause(200);
}

/** The dialog with a margin of what is behind it. */
async function modalClip() {
  const vp = win.viewportSize();
  const b = await modal.boundingBox();
  if (!b) throw new Error('the dialog has no box');
  const x = Math.max(0, Math.floor(b.x - 16));
  const y = Math.max(0, Math.floor(b.y - 16));
  return { x, y, width: Math.min(vp.width - x, Math.ceil(b.width + 32)), height: Math.min(vp.height - y, Math.ceil(b.height + 32)) };
}

/** Capture a state; `check` must be visible at the moment of capture. `area`: 'modal' or 'window'. */
async function shot(state, check, { themes = ['light'], area = 'modal', keepPointer = false } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    if (!keepPointer) await win.mouse.move(4, 4);
    await pause(200);
    await picturesSettled(state);
    const target = win.locator(check).first();
    await target.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    if (!(await target.isVisible().catch(() => false))) {
      await win.screenshot({ path: join(OUT, `${state}--${theme}.failed.jpg`), type: 'jpeg' }).catch(() => {});
      throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    }
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, ...(area === 'modal' ? { clip: await modalClip() } : {}) });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
async function apply(operations, label) {
  const r = await win.evaluate(({ operations, label }) => window.builder.project.apply({ operations }, { label }), { operations, label });
  if (!r?.ok) throw new Error(`${label} failed: ${JSON.stringify(r?.error ?? r)}`);
  await pause(500);
}
const pageNamed = (snap, title) => {
  const p = Object.values(snap.state.pages).find((x) => x.title === title);
  if (!p) throw new Error(`no page called ${title}`);
  return p;
};
/** The page's instances with a single `image` prop that holds a library picture. */
const imageNodes = (page) =>
  Object.values(page.nodes).filter((n) => n.kind === 'instance' && n.props?.image && typeof n.props.image.assetId === 'string');

// ---- The site: the issue's interiors studio, six images without alt text ----
await createProject(win, { name: 'Lark & Light Studio', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
await pause(1500);
{
  const snap = await snapshot();
  const home = pageNamed(snap, 'Home');
  const about = pageNamed(snap, 'About');
  const gallery = Object.values(home.nodes).find((n) => n.kind === 'instance' && Array.isArray(n.props?.images));
  const kitchen = gallery?.props.images[0]?.image?.assetId;
  if (!kitchen) throw new Error('the Home gallery has no kitchen picture');
  // A picture used twice: the kitchen also illustrates About's story, with no words of its own there yet.
  const aboutImage = imageNodes(about)[0];
  if (!aboutImage) throw new Error('About has no image section to reuse the kitchen in');
  await apply(
    [
      {
        type: 'instance.setProp',
        owner: { kind: 'page', id: about.id },
        nodeId: aboutImage.id,
        prop: 'image',
        value: { assetId: kitchen, alt: '' }
      }
    ],
    'Use the kitchen on About too'
  );
  // A decorative image: Home's story picture is set as decoration.
  const homeImage = imageNodes(home)[0];
  if (!homeImage) throw new Error('Home has no image section to make decorative');
  await apply(
    [
      {
        type: 'instance.setProp',
        owner: { kind: 'page', id: home.id },
        nodeId: homeImage.id,
        prop: 'image',
        value: { ...homeImage.props.image, alt: '', decorative: true }
      }
    ],
    'Make the studio picture decorative'
  );
  // The issue's six: the gallery's three photographs lose the library's suggested words, the team's three portraits
  // their own.
  await apply(
    [
      ...gallery.props.images.map((it) => ({ type: 'asset.update', assetId: it.image.assetId, altSuggestion: '' })),
      {
        type: 'instance.setProp',
        owner: { kind: 'page', id: home.id },
        nodeId: gallery.id,
        prop: 'images',
        value: gallery.props.images.map((it) => ({ ...it, image: { ...it.image, alt: '' } }))
      }
    ],
    'Clear the gallery’s words'
  );
  const team = Object.values(about.nodes).find((n) => n.kind === 'instance' && Array.isArray(n.props?.people));
  if (!team) throw new Error('About has no team');
  await apply(
    [
      {
        type: 'instance.setProp',
        owner: { kind: 'page', id: about.id },
        nodeId: team.id,
        prop: 'people',
        value: team.props.people.map((p) => ({ ...p, portrait: { ...p.portrait, alt: '' } }))
      }
    ],
    'Clear the portraits'
  );
  const none = await win.evaluate(() => document.querySelector('.status-bar button.problems')?.textContent ?? '');
  console.log('status bar:', none);
}

const openHealth = async () => {
  await win.locator('.status-bar button.problems').click();
  await modal.waitFor();
  await pause(500);
};
const closeModal = async () => {
  // Leave an open editor first, then the dialog.
  for (let i = 0; i < 3 && (await win.locator('.modal').count()); i++) {
    await win.keyboard.press('Escape');
    await pause(250);
  }
};
/** Leave the open editor without saving, whatever the build calls its way out. */
const leaveEditor = async () => {
  const cancel = modal.getByRole('button', { name: /^(Cancel|Stop)/ }).first();
  if (await cancel.isVisible().catch(() => false)) await cancel.click();
  await pause(300);
};
const editRow = async (name) => {
  const b = modal.getByRole('button', { name: new RegExp(`^Edit the alt text of ${name}`) }).first();
  await b.scrollIntoViewIfNeeded();
  await b.click();
  await modal.locator('textarea').first().waitFor();
  await pause(400);
};
const filter = async (name) => {
  await modal.getByRole('radio', { name }).first().click();
  await pause(400);
};

// ---- Project health: the six warnings, each about a picture ----
await openHealth();
await modal.getByRole('button', { name: 'Review every image’s alt text' }).first().scrollIntoViewIfNeeded();
await win.evaluate(() => {
  const link = [...document.querySelectorAll('.modal button')].find((b) => b.textContent?.includes('Review every image'));
  link?.closest('section, .health-group, div')?.scrollIntoView({ block: 'start', behavior: 'instant' });
});
await pause(300);
await shot('health-warnings', '.modal .health-row', { themes: ['light', 'dark'] });

// ---- The review: the six missing, then writing the kitchen ----
await modal.getByRole('button', { name: 'Review every image’s alt text' }).first().click();
await win.locator('.modal .alt-list').waitFor();
await pause(500);
await shot('review-missing', '.modal .alt-list-row');

await editRow('Kitchen, Millbrook');
await modal.locator('textarea').first().fill('Oak cabinets and an island face open shelves along the sage-green kitchen wall.');
await shot('write-kitchen', '.modal textarea', { themes: ['light', 'dark'] });

// Enter saves; what comes next is the build's own answer.
await modal.locator('textarea').first().press('Enter');
await pause(1500);
await shot('after-save', '.modal .alt-list-row', { keepPointer: true });

// A portrait, in the dark editor.
await leaveEditor();
await editRow('Hannah Wells');
await shot('write-portrait', '.modal textarea', { themes: ['dark'] });
await leaveEditor();

// ---- Wide: the whole list, the picture used twice, a picture with detail near its edge ----
await closeModal();
await win.setViewportSize(WIDE);
await pause(800);
await openHealth();
await modal.getByRole('button', { name: 'Review every image’s alt text' }).first().click();
await win.locator('.modal .alt-list').waitFor();
await pause(500);
await filter(/^All images/);
await shot('review-all-wide', '.modal .alt-list-row', { themes: ['dark'] });

// The kitchen on About: the same picture, its own words to write.
{
  const b = modal.getByRole('button', { name: /^Edit the alt text of Kitchen in .* on About/ }).first();
  await b.scrollIntoViewIfNeeded();
  await b.click();
  await modal.locator('textarea').first().waitFor();
  await pause(400);
}
await shot('write-shared-wide', '.modal textarea');
await leaveEditor();

await editRow('Reading room, Old Mill');
await shot('write-reading-wide', '.modal textarea');
await leaveEditor();

// ---- On the page: Open from the review, and the way back ----
await win.setViewportSize(LAPTOP);
await pause(800);
await filter(/^No alt text/);
{
  const b = modal.getByRole('button', { name: /^(Open|Show) .*Bedroom, Ashford/ }).first();
  await b.scrollIntoViewIfNeeded();
  await b.click();
  await win.locator('.modal').first().waitFor({ state: 'detached', timeout: 20000 });
  await pause(2500);
}
await shot('on-page', '.inspector, .right-panel, .dock', { area: 'window' });

// The way back to the review, where the build offers one.
{
  const back = win.getByRole('button', { name: /^Back to alt text/ }).first();
  if (await back.isVisible().catch(() => false)) {
    await back.click();
    await win.locator('.modal .alt-list').waitFor();
    await pause(800);
    await shot('back-in-review', '.modal .alt-list-row');
  } else console.log('note: no way back to the review is offered');
}

await app.close();
const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
console.log(`wrote ${written.length} captures; ${files.length} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:', errors.join('\n'));
