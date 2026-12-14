// Design capture for the Themes view's Sort select and its open list (GalleryFacet over OptionSelect): the orders with
// their line of explanation and the chosen one's check, at rest, with the pointer on another order, moved through with
// the keys, while a search is under way (Hot reads Best match), with the last order chosen, in light, dark and forced
// colors, and at the window's smallest size; beside it, the kind-of-site list, the same select's counted rows, which
// share the list's styles. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] [DESIGN_MIRROR_CACHE=/abs/cache] node tests/e2e/design/theme-sort.mjs
//
// The catalogue is the production one, mirrored into a signed fixture and handed to the app through its own fixture
// seam (SITEORIGIN_CATALOGUE_FIXTURE). Drives the real (built) app and writes `{state}--{theme}.png`: the select
// and its list at twice the window's scale, and the whole window for context. Each capture checks its state on screen
// after it settles and throws rather than writing a wrong image.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('theme sort capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'theme-sort');
mkdirSync(OUT, { recursive: true });
const { WORK, cleanup } = scratch('design-theme-sort');
const LAPTOP = { width: 1440, height: 900 };
const SMALLEST = { width: 1100, height: 700 }; // The window's minimum size.
const written = [];

// The production catalogue, mirrored into a signed fixture (tests/e2e/fixtures/mirror-catalogue.ts, the only step that
// reaches the network): its editors' ratings are what offer Top picks, which the local gallery fixture has none of.
const fixture = join(WORK, 'catalogue');
const mirrorArgs = [
  join('node_modules', 'tsx', 'dist', 'cli.mjs'),
  '--tsconfig',
  'tsconfig.node.json',
  'tests/e2e/fixtures/mirror-catalogue.ts',
  fixture
];
if (process.env.DESIGN_MIRROR_CACHE) mirrorArgs.push('--cache', process.env.DESIGN_MIRROR_CACHE);
const made = spawnSync(process.execPath, mirrorArgs, { encoding: 'utf8', timeout: 300000 });
assert.equal(made.status, 0, `the catalogue is mirrored: ${made.error?.message ?? made.stderr}`);

const { app, win, errors } = await launch(join(WORK, 'app'), { SITEORIGIN_CATALOGUE_FIXTURE: fixture }, { viewport: LAPTOP });
const cdp = await win.context().newCDPSession(win);
const pause = (ms) => win.waitForTimeout(ms);
const themes = win.locator('.themes-view');
const sortButton = themes.locator('.np-sort-facet .option-select-button');
const openList = '.option-select-list:not([hidden])';

async function scheme(theme) {
  if (theme === 'forced') await win.emulateMedia({ colorScheme: 'light', forcedColors: 'active', reducedMotion: 'reduce' });
  else await win.emulateMedia({ colorScheme: theme, forcedColors: 'none', reducedMotion: 'reduce' });
  await pause(250);
}

/** Every picture in sight drawn. */
async function settle() {
  const deadline = Date.now() + 15000;
  for (;;) {
    const pending = await win.evaluate(() => {
      const inView = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      };
      return [...document.querySelectorAll('img')].filter(inView).filter((i) => !i.complete || i.naturalWidth === 0).length;
    });
    if (!pending) break;
    if (Date.now() > deadline) throw new Error(`${pending} pictures in sight never finished loading`);
    await pause(200);
  }
  await pause(200);
}

/**
 * Capture `state` in each scheme. `check` must be visible, and `expect` (run in the page) must return true. `zoom`
 * clips to the select and its open list, padded, at scale 2; otherwise the whole window at scale 1.
 */
async function shot(state, check, { schemes = ['light'], zoom = true, facet = '.np-sort-facet', expect } = {}) {
  for (const theme of schemes) {
    await scheme(theme);
    await settle();
    if (
      !(await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false))
    )
      throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    if (expect && !(await win.evaluate(expect))) throw new Error(`state "${state}" (${theme}) failed its check; refusing to write`);
    let clip = { x: 0, y: 0, ...win.viewportSize(), scale: 1 };
    if (zoom) {
      const box = await win.evaluate(
        ({ facet, openList }) => {
          const rects = [document.querySelector(`.themes-view ${facet}`), document.querySelector(openList)]
            .filter(Boolean)
            .map((el) => el.getBoundingClientRect());
          const left = Math.min(...rects.map((r) => r.left)) - 40;
          const top = Math.min(...rects.map((r) => r.top)) - 24;
          const right = Math.max(...rects.map((r) => r.right)) + 40;
          const bottom = Math.max(...rects.map((r) => r.bottom)) + 24;
          return {
            x: Math.max(0, left),
            y: Math.max(0, top),
            width: Math.min(innerWidth, right) - Math.max(0, left),
            height: Math.min(innerHeight, bottom) - Math.max(0, top)
          };
        },
        { facet, openList }
      );
      clip = { ...box, scale: 2 };
    }
    const path = join(OUT, `${state}--${theme}.png`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
    writeFileSync(path, Buffer.from(data, 'base64'));
    written.push(path);
    console.log('wrote', path);
  }
  await scheme('light');
}

const listOpen = () => !!document.querySelector('.option-select-list:not([hidden])');
const activeIs = (name) =>
  `(() => document.querySelector('.option-select-list:not([hidden]) .option-select-option.is-active .option-select-name')?.textContent === ${JSON.stringify(name)})()`;

async function park() {
  const { width, height } = win.viewportSize();
  await win.mouse.move(width - 4, height - 4);
}
async function openSort() {
  await sortButton.click();
  await pause(250);
  await park();
  await pause(150);
}
async function closeList() {
  await win.keyboard.press('Escape');
  await pause(200);
}

await win.locator('.welcome-hero').waitFor({ timeout: 30000 });
await win.locator('.welcome-side').getByRole('button', { name: 'Browse themes', exact: true }).click();
await themes.waitFor();
await win.waitForFunction(() => document.querySelector('.themes-view')?.getAttribute('data-step') === 'gallery');
await themes.locator('.design-grid .design-card').nth(5).waitFor({ timeout: 30000 });
await sortButton.waitFor();
await scheme('light');

// Closed: the select in its line, beside the count.
await park();
await shot('sort-closed', '.themes-view .np-sort-facet', { expect: () => !document.querySelector('.option-select-list:not([hidden])') });

// Open at rest, the chosen order (Hot) highlighted as the list opens on it.
await openSort();
await shot('sort-open', openList, { schemes: ['light', 'dark', 'forced'], expect: listOpen });
// The same, in the whole window, for where it sits.
await shot('sort-open-window', openList, { zoom: false, expect: listOpen });

// The pointer on another order: the row it would choose, beside the chosen one.
await win.locator(openList).getByRole('option', { name: 'Newest' }).hover();
await pause(200);
await shot('sort-hover', openList, { schemes: ['light', 'dark'], expect: activeIs('Newest') });
await closeList();

// Opened and moved through with the keys: focus on the button, the keys' row two down.
await park();
await sortButton.focus();
await win.keyboard.press('ArrowDown');
await pause(200);
await win.keyboard.press('ArrowDown');
await win.keyboard.press('ArrowDown');
await pause(200);
await shot('sort-keyed', openList, { schemes: ['light', 'dark'], expect: activeIs('Top picks') });
await closeList();

// The last order chosen: its check on the last row.
await sortButton.click();
await pause(200);
await win.locator(openList).getByRole('option', { name: 'Name' }).click();
await pause(400);
await openSort();
await shot('sort-name-chosen', openList, {
  expect: () =>
    document.querySelector('.option-select-list:not([hidden]) [aria-selected="true"] .option-select-name')?.textContent === 'Name'
});
await win.locator(openList).getByRole('option', { name: 'Hot' }).click();
await pause(400);

// A search under way: Hot reads Best match.
const search = themes.getByRole('combobox', { name: 'Search theme designs' });
await search.fill('bakery');
await pause(700);
await search.blur();
await pause(300);
await openSort();
await shot('sort-searching', openList, {
  expect: () =>
    [...document.querySelectorAll('.option-select-list:not([hidden]) .option-select-name')].some((n) => n.textContent === 'Best match')
});
await closeList();
await search.fill('');
await pause(600);
await search.blur();
await pause(300);

// The window's smallest size.
await win.setViewportSize(SMALLEST);
await pause(500);
await openSort();
await shot('sort-smallest', openList, { expect: listOpen });
await closeList();
await win.setViewportSize(LAPTOP);
await pause(500);

// The kinds of site: the counted rows of the same select, sharing the list's styles.
await themes.locator('.np-kind-facet .option-select-button').click();
await pause(300);
await park();
await shot('kind-open', '.np-facet-counts:not([hidden])', { facet: '.np-kind-facet', expect: listOpen });
await closeList();

if (errors.length) throw new Error(`the page threw: ${errors.join('\n')}`);
await app.close();

const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
for (const p of written) if (!files.includes(p.slice(OUT.length + 1))) throw new Error(`missing ${p}`);
console.log(`theme sort capture: ${written.length} images in ${OUT}`);
cleanup();
