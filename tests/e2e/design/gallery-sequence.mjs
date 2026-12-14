// Design capture harness for composing a gallery in the Inspector (#5935): choosing more photographs for a gallery
// that already has some, putting the new ones in order, adding them, moving one into the opening row, giving it a
// caption and going back to the whole sequence; with three, six and a dozen photographs, in a laptop window and a
// larger workspace. Drives the real built app and writes one PNG per state. Opt-in only, never part of
// `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/gallery-sequence.mjs
//
// The photographs go through the app's own import seam (project.importAssets), and every change through the
// Inspector's own controls. Each capture is verified after it settles; a state that did not render throws instead of
// writing a plausible-looking wrong image. Files are named `seq-{state}--{size}-{theme}.png` and show the whole window,
// so the page and the Inspector are seen together.
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('gallery sequence capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'gallery-sequence');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-sequence-')));
const STARTER = resolve('tests/fixtures/sample-photos');
const SIZES = { laptop: { width: 1280, height: 800 }, large: { width: 1728, height: 1080 } };

// ---- Fixtures: six more interiors much like the starter's, for a gallery of a dozen ----
const FIX = join(WORK, 'fixtures');
mkdirSync(FIX, { recursive: true });
const extra = [
  ['dining', 'dining-room-evening', ['--flip', 'horizontal']],
  ['kitchen', 'kitchen-island', ['-c', '520', '760']],
  ['bedroom', 'bedroom-linen', ['--flip', 'horizontal']],
  ['reading', 'reading-chair-lamp', ['-c', '540', '720']],
  ['studio', 'studio-samples', ['--flip', 'horizontal']],
  ['hero', 'living-room-sofa', ['-c', '560', '780']]
];
const fixtures = extra.map(([from, name, args]) => {
  const dest = join(FIX, `${name}.jpg`);
  execFileSync('sips', [...args, join(STARTER, `${from}.jpg`), '--out', dest], { stdio: 'ignore' });
  execFileSync('sips', ['-Z', '1000', dest], { stdio: 'ignore' });
  return dest;
});

// ---- App ----
const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(SIZES.laptop);
await win.waitForSelector('.welcome');
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

const picker = win.locator('.insp-pick-many');
const field = win.locator('[data-list="images"]').first();

async function settleImages() {
  await win
    .waitForFunction(
      () =>
        [...document.querySelectorAll('aside.dock img')]
          .filter((i) => {
            const r = i.getBoundingClientRect();
            return r.height > 0 && r.bottom > 0 && r.top < innerHeight;
          })
          .every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 30000 }
    )
    .catch(() => {});
  await pause(500);
}

/**
 * Capture the whole window at each size and theme; `check` must be visible at the moment of capture. `before` runs
 * after each resize (to bring the part shown back into view). The window goes back to the laptop size, in light.
 */
async function shot(state, check, { sizes = ['laptop'], themes = ['light'], before, keep = false } = {}) {
  for (const size of sizes) {
    await win.setViewportSize(SIZES[size]);
    await pause(500);
    for (const theme of themes) {
      await win.emulateMedia({ colorScheme: theme });
      await pause(250);
      if (before) await before();
      if (!keep) await win.mouse.move(700, SIZES[size].height - 12);
      await settleImages();
      const visible = await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false);
      if (!visible) {
        await win.screenshot({ path: join(OUT, `debug-${state}--${size}-${theme}.png`) }).catch(() => {});
        throw new Error(`state "${state}" (${size}, ${theme}) did not render "${check}"; refusing to write`);
      }
      const path = join(OUT, `seq-${state}--${size}-${theme}.png`);
      await win.screenshot({ path });
      written.push(path);
      console.log('wrote', path);
    }
  }
  await win.emulateMedia({ colorScheme: 'light' });
  await win.setViewportSize(SIZES.laptop);
  await pause(400);
}

// ---- The Business starter, then the extra photographs through the real import seam ----
const sites = join(WORK, 'sites');
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Lark & Light Studio', parentDir: dir, starter: 'business', sampleImages: true }),
  sites
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 90000 });
await pause(1200);

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
const galleryRows = async () => {
  const snap = await snapshot();
  for (const p of Object.values(snap.state.pages))
    for (const n of Object.values(p.nodes))
      if (n.kind === 'instance' && snap.state.components[n.definitionId]?.componentId === 'media.gallery')
        return n.props.images.map((row) => ({
          id: row.id,
          assetId: row.image?.assetId,
          name: snap.state.assets.assets[row.image?.assetId]?.name
        }));
  throw new Error('the starter has no gallery');
};
const start = await galleryRows();
if (start.length !== 3) throw new Error(`the starter's gallery has ${start.length} images, not 3`);

// The gallery, reached from where its first image is used; then back to Pages, as the author works.
await win.locator('.rail [aria-label="Assets"]').click();
await pause(600);
await win.locator(`[data-asset="${start[0].assetId}"]`).click();
await win.locator('.asset-detail').waitFor();
await win
  .locator('.asset-use', { hasText: /gallery/i })
  .first()
  .click();
await field.waitFor();
// The six extra photographs are imported once the gallery is open: Assets above shows the newest first, and the
// starter's own image has to be in its first rows to be clicked.
const imported = await win.evaluate((paths) => window.builder.project.importAssets(paths), fixtures);
if (!imported.ok && !imported.assetIds.length) throw new Error(`fixture import failed: ${imported.message}`);
const importedNames = await win.evaluate(async (ids) => {
  const snap = await window.builder.project.snapshot();
  return ids.map((id) => snap.state.assets.assets[id]?.name);
}, imported.assetIds);
console.log('imported', imported.assetIds.length, JSON.stringify(importedNames));
await pause(1200);
await win.locator('.rail [aria-label="Pages"]').click();
await pause(600);
// That route opens the image used: the overview has every photograph closed.
const openHead = field.locator('[aria-expanded="true"][id^="list-head-"]');
if (await openHead.count()) {
  await openHead.first().click();
  await pause(400);
}
const showField = async () => {
  await field.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await pause(300);
};
await showField();
await shot('rest-3', '[data-list="images"]', { sizes: ['laptop', 'large'], before: showField });

// ---- Choose three more interiors, then swap the first two ----
const openPicker = async () => {
  await field.locator('.insp-pick-open').click();
  await picker.waitFor({ timeout: 10000 });
  await pause(600);
};
// By its whole name: a chosen one adds its place after a comma. Imported names keep their file's lower case.
const tile = (name) => picker.locator(`.insp-pick-tile:is([aria-label="${name}" i], [aria-label^="${name}," i])`).first();
const choose = async (names) => {
  for (const n of names) {
    await tile(n).evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    await tile(n).click();
    await pause(150);
  }
};
await openPicker();
await choose(['Studio table', 'Dining room', 'Hero interior']);
// The field from its label: the sequence, then the picker under it, as the author sees them while choosing.
const pickerTop = async () => {
  await field.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await pause(300);
};
const pickerEnd = async () => {
  await picker.locator('.insp-pick-foot').evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await pause(300);
};
await pickerTop();
await shot('pick-chosen', '.insp-pick-tile.current', { before: pickerTop });
// Swap the first two: Dining room goes before Studio table.
const later = win.getByRole('button', { name: /^Move Studio table (down|later)$/ });
// The moves show for the chosen image picked in the sequence, where there is one.
if (!(await later.count())) await win.locator('.seq-tile[aria-label^="Studio table" i]').click();
await later.first().click();
await pause(400);
await pickerEnd();
await shot('pick-swapped', '.insp-pick-foot', { sizes: ['laptop', 'large'], themes: ['light', 'dark'], before: pickerEnd });

// ---- Add: the moment the new photographs join the others ----
await picker.getByRole('button', { name: /^Add 3 images$/ }).click();
await picker.waitFor({ state: 'detached', timeout: 15000 });
await pause(1500);
const six = await galleryRows();
if (six.length !== 6) throw new Error(`the gallery has ${six.length} images after adding, not 6`);
await shot('added-6', '[data-list="images"]', { sizes: ['laptop', 'large'], keep: true });

// ---- Move Dining room into the opening row, then give it a caption ----
const dining = six.find((r) => /dining/i.test(r.name ?? ''));
if (!dining) throw new Error('Dining room was not added');
const head = win.locator(`#list-head-${dining.id}`);
await head.click();
await pause(500);
for (let i = six.indexOf(dining); i > 1; i--) {
  await win.locator(`#list-up-${dining.id}`).click();
  await pause(900);
}
const moved = await galleryRows();
if (moved[1]?.id !== dining.id) throw new Error(`Dining room is at ${moved.findIndex((r) => r.id === dining.id) + 1}, not 2`);
await shot('moved', `#list-item-${dining.id}`, { sizes: ['laptop', 'large'], keep: true });

const caption = win.locator(`#list-item-${dining.id}`).getByLabel('Caption', { exact: true });
await caption.scrollIntoViewIfNeeded();
await caption.click();
await caption.pressSequentially('Dining room, Ashford', { delay: 20 });
await pause(800);
await shot('caption', `#list-item-${dining.id}`, { sizes: ['laptop', 'large'], themes: ['light', 'dark'], keep: true });
// Leave the field so the caption saves, then go back to the whole sequence.
await win.keyboard.press('Tab');
await pause(800);
// Closed from its picture, the Inspector brings the whole sequence back into view itself, the photograph marked in it.
await head.click();
await pause(800);
await shot('overview-6', '[data-list="images"]', { sizes: ['laptop'], keep: true });

// ---- A dozen: six more similar photographs ----
await openPicker();
await choose(['Dining room evening', 'Kitchen island', 'Bedroom linen', 'Reading chair lamp', 'Studio samples', 'Living room sofa']);
await pickerEnd();
await shot('pick-12', '.insp-pick-foot', { sizes: ['laptop', 'large'], before: pickerEnd });
await picker.getByRole('button', { name: /^Add 6 images$/ }).click();
await picker.waitFor({ state: 'detached', timeout: 15000 });
await pause(1500);
const twelve = await galleryRows();
if (twelve.length !== 12) throw new Error(`the gallery has ${twelve.length} images, not 12`);
await showField();
await shot('rest-12', '[data-list="images"]', { sizes: ['laptop', 'large'], before: showField });
// Working on the ninth photograph of the dozen.
const ninth = twelve[8];
await win.locator(`#list-head-${ninth.id}`).click();
await pause(800);
await shot('focus-12', `#list-item-${ninth.id}`, { sizes: ['laptop', 'large'], keep: true });

await app.close();
rmSync(WORK, { recursive: true, force: true });

const pngs = readdirSync(OUT).filter((f) => f.startsWith('seq-') && f.endsWith('.png')).length;
console.log(`gallery sequence capture: ${written.length} written, ${pngs} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (pngs < written.length) throw new Error('fewer PNGs on disk than captures written');
