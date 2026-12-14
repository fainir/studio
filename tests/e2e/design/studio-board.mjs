// Design capture for Component Studio's Compare board (panels/StudioBoard.tsx, #3465, #5924): the composition in view
// when an author chooses between a component's options. Two components are made through the real edit pipeline on the
// Studio starter: a narrow Project feature (680 px wide, a photograph, a category, a title and a description, with three
// colour schemes, three photo shapes and three spacings, placed on three pages) and a full-width Banner with one axis.
// The board is captured in rows and in a three-by-three grid, at Desktop and Phone, with long copy, at the three window
// sizes the editor has to hold (1600 × 960, 1440 × 900, 1100 × 700), zoomed to 100%, with keyboard focus on a frame,
// and through the round trip: a combination chosen back to the canvas, and Compare opened again. Opt-in only, never
// part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 DESIGN_CAPTURE_DIR=/abs/out node tests/e2e/design/studio-board.mjs
//
// Every capture is checked on screen after it settles (each frame's preview mounted and measured); a state that did
// not render throws rather than write a plausible-looking wrong image. Files are `{state}--{theme}.png`.
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { MOD, createProject, launch, sampleAsset, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('studio board capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'studio-board');
if (!isAbsolute(OUT)) throw new Error('DESIGN_CAPTURE_DIR must be an absolute path outside the repository');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];
const TALL = { width: 1600, height: 960 };
const WIDE = { width: 1440, height: 900 };
const COMPACT = { width: 1100, height: 700 };

const { WORK, cleanup } = scratch('design-studio-board');
const { app, win, errors } = await launch(WORK, {}, { viewport: WIDE });
win.setDefaultTimeout(30000);
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
await win.emulateMedia({ reducedMotion: 'reduce' });
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

await createProject(win, { name: 'Forma Editions', parentDir: join(WORK, 'sites'), starter: 'studio', sampleImages: true });

const apply = (operations, label) =>
  win.evaluate(
    async ([operations, label]) => {
      const r = await window.builder.project.apply({ operations, label });
      if (!r.ok) throw new Error(`${label}: ${r.error?.message}`);
      return r.results;
    },
    [operations, label]
  );

// ---- The issue's Project feature: 680 px of content on a full-width page ----
const scheme = (bg, ink) => ({ root: { base: { background: bg, color: ink } } });
const [feature] = await apply(
  [
    {
      type: 'component.upsert',
      name: 'Project feature',
      properties: {
        photo: { type: 'image', label: 'Project photograph', default: { assetId: sampleAsset('studio'), alt: 'A reading room' } },
        category: { type: 'string', label: 'Project category', default: 'Residential interiors' },
        title: { type: 'string', label: 'Project title', default: 'The Old Mill' },
        description: {
          type: 'string',
          label: 'Description',
          multiline: true,
          default: 'A reading room in the heart of the old house, with red wool, warm oak and views over the garden.'
        }
      },
      nodes: [
        {
          kind: 'element',
          id: 'root',
          tag: 'section',
          children: ['photo', 'category', 'title', 'description'],
          styles: {
            base: {
              layout: 'stack',
              gap: '16px',
              maxWidth: '680px',
              marginInline: 'auto',
              paddingBlock: '32px',
              paddingInline: '32px',
              background: '#f1ece4',
              color: '#221f1c'
            }
          }
        },
        {
          kind: 'image',
          id: 'photo',
          name: 'Photograph',
          image: { $prop: 'photo' },
          styles: { base: { aspectRatio: '21/9', objectFit: 'cover', width: '100%' } }
        },
        {
          kind: 'text',
          id: 'category',
          name: 'Category',
          text: { $prop: 'category' },
          styles: { base: { fontSize: '13px', letterSpacing: '0.12em' } }
        },
        {
          kind: 'text',
          id: 'title',
          name: 'Title',
          tag: 'h2',
          text: { $prop: 'title' },
          styles: { base: { fontSize: '40px', lineHeight: '1.1' } }
        },
        {
          kind: 'text',
          id: 'description',
          name: 'Description',
          text: { $prop: 'description' },
          styles: { base: { fontSize: '18px', lineHeight: '1.55' } }
        }
      ],
      variantAxes: {
        scheme: {
          label: 'Color scheme',
          default: 'linen',
          options: {
            linen: { label: 'Linen' },
            midnight: { label: 'Midnight blue', styles: scheme('#1b2540', '#ffffff') },
            terracotta: { label: 'Terracotta', styles: scheme('#a94f2c', '#fff8f2') }
          }
        },
        shape: {
          label: 'Photo shape',
          default: 'panoramic',
          options: {
            panoramic: { label: 'Panoramic' },
            landscape: { label: 'Landscape', styles: { photo: { base: { aspectRatio: '3/2' } } } },
            square: { label: 'Square', styles: { photo: { base: { aspectRatio: '1/1' } } } }
          }
        },
        spacing: {
          label: 'Spacing',
          default: 'regular',
          options: {
            compact: { label: 'Compact', styles: { root: { base: { paddingBlock: '16px', paddingInline: '16px', gap: '8px' } } } },
            regular: { label: 'Regular' },
            spacious: { label: 'Spacious', styles: { root: { base: { paddingBlock: '56px', paddingInline: '56px', gap: '24px' } } } }
          }
        }
      }
    }
  ],
  'Make Project feature'
);
// ---- A full-width banner with one axis ----
const [banner] = await apply(
  [
    {
      type: 'component.upsert',
      name: 'Studio banner',
      properties: {
        heading: { type: 'string', label: 'Heading', default: 'Rooms that hold a life well lived' },
        intro: {
          type: 'string',
          label: 'Introduction',
          multiline: true,
          default: 'We design and furnish homes across the Cape, from first sketch to the last cushion.'
        }
      },
      nodes: [
        {
          kind: 'element',
          id: 'root',
          tag: 'section',
          children: ['heading', 'intro'],
          styles: {
            base: { layout: 'stack', gap: '12px', paddingBlock: '72px', paddingInline: '48px', background: '#e8e1d6', color: '#221f1c' }
          }
        },
        {
          kind: 'text',
          id: 'heading',
          name: 'Heading',
          tag: 'h2',
          text: { $prop: 'heading' },
          styles: { base: { fontSize: '48px', lineHeight: '1.1' } }
        },
        { kind: 'text', id: 'intro', name: 'Introduction', text: { $prop: 'intro' }, styles: { base: { fontSize: '19px' } } }
      ],
      variantAxes: {
        tone: {
          label: 'Tone',
          default: 'sand',
          options: {
            sand: { label: 'Sand' },
            forest: { label: 'Forest', styles: scheme('#24392c', '#f4f1ea') },
            ink: { label: 'Ink', styles: scheme('#14161a', '#f4f1ea') }
          }
        }
      }
    }
  ],
  'Make Studio banner'
);
const featureId = feature.definitionId;
const bannerId = banner.definitionId;
// Placed on Home, Work and Process, as the issue's author had it.
const pages = await win.evaluate(async () => {
  const s = (await window.builder.project.snapshot()).state;
  return Object.values(s.pages).map((p) => ({ id: p.id, title: p.title }));
});
const home = await win.evaluate(async () => (await window.builder.project.snapshot()).state.site.homePageId);
const targets = [
  home,
  ...pages
    .filter((p) => p.id !== home)
    .slice(0, 2)
    .map((p) => p.id)
];
for (const pageId of targets)
  await apply(
    [{ type: 'node.insert', owner: { kind: 'page', id: pageId }, parentId: null, index: 1, definitionId: featureId }],
    'Place it'
  );
await apply(
  [{ type: 'node.insert', owner: { kind: 'page', id: home }, parentId: null, index: 2, definitionId: bannerId }],
  'Place the banner'
);
await pause(1500);

const band = win.locator('.mode-band');
const board = win.getByTestId('studio-board');
const device = (name) => win.locator(`.toolbar .segmented[aria-label="Preview width"] [role="radio"][aria-label="${name}"]`);
const previewRoot = (f, id) =>
  f
    .locator(`[data-so-ctx="preview:${id}|preview"] [data-so-node="root"], [data-so-ctx="preview:${id}|preview"][data-so-node="root"]`)
    .first();

async function openStudio(name, id) {
  await win.locator('.canvas').focus();
  await win.keyboard.press(`${MOD}+K`);
  await win.locator('.cmdk').waitFor();
  await win.keyboard.type(`${name} studio`);
  await win.locator('.cmdk [role="option"]', { hasText: 'in Component Studio' }).first().click();
  await band.filter({ hasText: `${name} in Component Studio` }).waitFor({ timeout: 30000 });
  await previewRoot(win.frameLocator('.frame-box iframe'), id).waitFor({ timeout: 60000 });
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(1200);
}

/** Every frame on the board mounted, its bridge up and its component measured. */
async function boardReady(id, count) {
  await board.waitFor();
  const cards = board.locator('[data-studio-board-option]');
  await win.waitForFunction(
    ([n]) => document.querySelectorAll('[data-testid="studio-board"] [data-studio-board-option]').length === n,
    [count],
    { timeout: 30000 }
  );
  const n = await cards.count();
  for (let i = 0; i < n; i++) {
    const f = cards.nth(i).frameLocator('iframe');
    await previewRoot(f, id).waitFor({ timeout: 60000 });
    await f.locator('html[data-so-bridge="preview"]').waitFor({ state: 'attached', timeout: 30000 });
  }
  await win.waitForFunction(
    () => [...document.querySelectorAll('[data-testid="studio-board"] [data-fit]')].every((el) => el.getAttribute('data-fit') === 'fitted'),
    null,
    { timeout: 30000 }
  );
  await pause(1500);
}

const rest = async () => {
  const v = win.viewportSize();
  await win.mouse.move(v.width - 8, v.height - 6);
};

async function shot(state, check, { themes = BOTH, keepPointer = false } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    if (!keepPointer) await rest();
    await pause(700);
    if (
      !(await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false))
    )
      throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
}

async function size(v, id, count) {
  await win.setViewportSize(v);
  await pause(1000);
  if (await board.isVisible().catch(() => false)) await boardReady(id, count);
}
const layout = (name) => board.locator('.segmented [role="radio"]', { hasText: name }).first();

// ---- Project feature: one axis in rows, Desktop ----
await openStudio('Project feature', featureId);
await win.setViewportSize(TALL);
await pause(800);
await band.locator('[data-studio-board-open]').click();
await boardReady(featureId, 3);
await shot('feature-rows-desktop-1600', '[data-testid="studio-board"]');
await size(WIDE, featureId, 3);
await shot('feature-rows-desktop-1440', '[data-testid="studio-board"]', { themes: ['light'] });
await size(COMPACT, featureId, 3);
await shot('feature-rows-desktop-1100', '[data-testid="studio-board"]', { themes: ['light'] });

// ---- The grid: colour scheme down, photo shape across ----
await size(TALL, featureId, 3);
await layout('Grid').click();
await board.locator('[data-studio-board-across-axis]').selectOption('shape');
await boardReady(featureId, 9);
await shot('feature-grid-desktop-1600', '[data-testid="studio-board"]');
await size(COMPACT, featureId, 9);
await shot('feature-grid-desktop-1100', '[data-testid="studio-board"]', { themes: ['light'] });
await size(WIDE, featureId, 9);
await shot('feature-grid-desktop-1440', '[data-testid="studio-board"]', { themes: ['dark'] });

// ---- The same grid at Phone ----
await device('Phone').click();
await boardReady(featureId, 9);
await shot('feature-grid-phone-1440', '[data-testid="studio-board"]');
await size(COMPACT, featureId, 9);
await shot('feature-grid-phone-1100', '[data-testid="studio-board"]', { themes: ['light'] });
await size(WIDE, featureId, 9);

// ---- Rows at Phone, then long copy at Desktop ----
await layout('Rows').click();
await boardReady(featureId, 3);
await shot('feature-rows-phone-1440', '[data-testid="studio-board"]', { themes: ['light'] });
await device('Desktop').click();
await boardReady(featureId, 3);
// Spacing down the side, colour across: a three-by-three of the third axis.
await board.locator('[data-studio-board-axis]').first().selectOption('spacing');
await layout('Grid').click();
await boardReady(featureId, 9);
await shot('feature-grid-spacing-1440', '[data-testid="studio-board"]', { themes: ['light'] });
// The grid at 100% with keyboard focus on a frame: no name to carry the ring, so it shows on the frame itself.
await board.locator('[data-studio-board-zoom-level]').click();
await boardReady(featureId, 9);
await board.locator('.studio-board-card button').first().focus();
await win.keyboard.press('Tab');
await pause(400);
await shot('feature-grid-zoom-focus-1440', '[data-testid="studio-board"]', { themes: ['light'] });
await board.locator('[data-studio-board-fit]').click();
await pause(800);
// Chosen from the grid (the option the canvas already shows), then Compare again: the grid comes back as it was.
await board.locator('.studio-board-card.current .studio-board-frame').first().click();
await board.waitFor({ state: 'detached' });
await pause(800);
await band.locator('[data-studio-board-open]').click();
await boardReady(featureId, 9);
await shot('feature-grid-reopened-1440', '[data-testid="studio-board"]', { themes: ['dark'] });
await layout('Rows').click();
await board.locator('[data-studio-board-axis]').first().selectOption('scheme');
await boardReady(featureId, 3);
// Long copy: the sample changed under the board (the band stays in reach).
const sample = band.locator('[data-studio-sample]');
const sampleOptions = await sample.locator('option').evaluateAll((os) => os.map((o) => o.value));
if (!sampleOptions.includes('long')) throw new Error(`no long sample: ${sampleOptions.join(', ')}`);
await sample.selectOption('long');
await pause(1500);
await boardReady(featureId, 3);
await shot('feature-rows-long-1440', '[data-testid="studio-board"]', { themes: ['light', 'dark'] });
await sample.selectOption(sampleOptions[0]);
await pause(1500);
await boardReady(featureId, 3);

// ---- The small print: 100%, panned ----
await board.locator('[data-studio-board-zoom-level]').click();
await boardReady(featureId, 3);
await shot('feature-rows-zoom100-1440', '[data-testid="studio-board"]', { themes: ['light'] });
await board.locator('[data-studio-board-fit]').click();
await pause(800);
// Each page's whole width, its margins as a visitor sees them, and back to the band round the component.
await board.locator('[data-studio-board-whole]').click();
await pause(800);
await boardReady(featureId, 3);
await shot('feature-rows-whole-1440', '[data-testid="studio-board"]', { themes: ['light'] });
await board.locator('[data-studio-board-whole]').click();
await pause(800);

// ---- Keyboard focus on the second frame, and the pointer over the third ----
await board.locator('[data-studio-board-option] button').first().focus();
await win.keyboard.press('Tab');
await pause(300);
await board.locator('[data-studio-board-option]').nth(2).hover();
await shot('feature-rows-focus-hover-1440', '[data-testid="studio-board"]', { themes: ['light'], keepPointer: true });

// ---- The round trip: Midnight blue chosen back to the canvas, then Compare again ----
await board.locator('[data-studio-board-option="midnight"] button').first().click();
await board.waitFor({ state: 'detached' });
await pause(2000);
await shot('feature-chosen-canvas-1440', '.mode-band', { themes: ['light', 'dark'] });
await band.locator('[data-studio-board-open]').click();
await boardReady(featureId, 3);
await shot('feature-reopened-1440', '[data-testid="studio-board"]', { themes: ['light'] });
await board.focus();
await win.keyboard.press('Escape');
await board.waitFor({ state: 'detached' });
await pause(600);
await win.locator('.mode-band-done').click();
await band.waitFor({ state: 'detached' });
await pause(800);

// ---- The full-width banner: one axis ----
await openStudio('Studio banner', bannerId);
await band.locator('[data-studio-board-open]').click();
await boardReady(bannerId, 3);
await shot('banner-rows-desktop-1440', '[data-testid="studio-board"]');
await size(COMPACT, bannerId, 3);
await shot('banner-rows-desktop-1100', '[data-testid="studio-board"]', { themes: ['dark'] });
await size(WIDE, bannerId, 3);

await app.close();
cleanup();

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`studio board capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
