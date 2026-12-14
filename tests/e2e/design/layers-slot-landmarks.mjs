// Design capture harness for how Layers relates a two-sided layout's columns, the places their content goes and a card
// repeated on both sides to the canvas (#6066). Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/layers-slot-landmarks.mjs
//
// It opens the business starter's First visit page and, through the app's own edit seam
// (window.builder.project.apply), adds one reusable card to the Split layout's first side, below the checklist, and the
// same card to its second side, below the call-out. Then it walks the three moves the issue names: styling the second
// column, picking where the next card goes, and finding the card's second copy, at desktop and phone sizes and at the
// narrowest and a wider sidebar. Each state is verified after it settles; a state that did not render throws instead of
// writing a wrong image. Files are `{state}--{theme}.png`, the whole window.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openInspector } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('layers slot landmarks design capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
// Defaults to a folder under the OS temp folder; set DESIGN_CAPTURE_DIR to keep the images elsewhere.
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'layers-slot-landmarks');
mkdirSync(OUT, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-slot-landmarks-')));
const THEMES = ['light', 'dark'];

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize({ width: 1440, height: 900 });
await win.waitForSelector('.welcome');
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
}

/**
 * Capture a state per theme. `prepare` runs after the theme is set (a hover, a focus); otherwise the pointer rests in
 * the window's corner. `check` must be visible at the moment of capture.
 */
async function shot(state, check, { themes = ['light'], prepare } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    if (prepare) await prepare();
    else {
      await win.mouse.move(1435, 895);
      await pause(150);
    }
    await pause(500);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

// ---- Project and page ----
const sites = join(WORK, 'sites');
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Le Pain du Cap', parentDir: dir, starter: 'business', sampleImages: true }),
  sites
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 120000 });

const rail = (name) => win.locator(`.rail [aria-label="${name}"]`);
const openRail = async (name) => {
  if ((await rail(name).getAttribute('aria-pressed')) !== 'true') await rail(name).click();
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(300);
};

// A First visit page, added from Pages and opened.
await openRail('Pages');
await win.locator('.side-panel .btn', { hasText: 'Add page' }).click();
await win.keyboard.type('First visit');
await win.keyboard.press('Enter');
await pause(1500);
await win.locator('.side-panel [role="treeitem"]', { hasText: 'First visit' }).first().click();
await pause(2500);

// ---- The scene: a Split layout with a checklist on its first side, key facts and a call-out on its second, and one
// reusable card on each side ----
const seeded = await win.evaluate(async () => {
  const api = window.builder.project;
  const st = (await api.snapshot()).state;
  const page = Object.values(st.pages).find((p) => p.title === 'First visit');
  if (!page) throw new Error('the First visit page was not added');
  const owner = { kind: 'page', id: page.id };
  const apply = async (ops, label) => {
    const r = await api.apply({ operations: ops }, { label });
    if (!r.ok) throw new Error(`${label}: ${r.error?.message}`);
    return r.results ?? [];
  };
  const one = async (op, label) => (await apply([{ owner, ...op }], label))[0]?.nodeId;
  // An introduction above the layout, so the tree has a section before it.
  await one({ type: 'node.insert', componentId: 'hero.split', index: 0 }, 'Seed intro').catch(() => null);
  const splitId = await one({ type: 'node.insert', componentId: 'layout.split' }, 'Seed split');
  await one({ type: 'node.rename', nodeId: splitId, name: 'Before the doorbell rings' }, 'Name');
  await one({ type: 'node.insert', componentId: 'faq.list' }, 'Seed questions').catch(() => null);
  const split = (await api.snapshot()).state.pages[page.id].nodes[splitId];
  const def = st.components[split.definitionId] ?? (await api.snapshot()).state.components[split.definitionId];
  const [first, second] = Object.keys(def.slots);
  const checklist = await one({ type: 'node.insert', parentId: splitId, slot: first, primitive: 'stack' }, 'Seed checklist');
  await one({ type: 'node.rename', nodeId: checklist, name: 'Checklist' }, 'Name');
  await one({ type: 'node.insert', parentId: checklist, primitive: 'heading', text: 'Before the doorbell rings' }, 'Seed');
  await one(
    { type: 'node.insert', parentId: checklist, primitive: 'paragraph', text: 'Bring what you have. We’ll take the measurements.' },
    'Seed'
  );
  await one({ type: 'node.insert', parentId: splitId, slot: second, componentId: 'block.facts' }, 'Seed facts');
  await one({ type: 'node.insert', parentId: splitId, slot: second, componentId: 'block.callout' }, 'Seed callout');
  const card = await one({ type: 'node.insert', parentId: splitId, slot: first, primitive: 'stack' }, 'Seed card');
  await one({ type: 'node.insert', parentId: card, primitive: 'heading', text: 'Le pain de campagne' }, 'Seed heading');
  const button = await one({ type: 'node.insert', parentId: card, primitive: 'button', text: 'Voir le programme' }, 'Seed button');
  // Linked, so the button carries no missing-link warning of its own into the pictures.
  const about = Object.values(st.pages).find((p) => p.route === '/about/') ?? Object.values(st.pages)[0];
  await one({ type: 'node.setContent', nodeId: button, field: 'link', value: { type: 'page', target: about.id } }, 'Link');
  const firstCopy = await one({ type: 'component.createFromNode', nodeId: card, name: 'Workshop booking' }, 'Make component');
  const now = (await api.snapshot()).state.pages[page.id];
  const placed = now.nodes[firstCopy] ?? Object.values(now.nodes).find((n) => n.kind === 'instance' && n.id === firstCopy);
  if (!placed || placed.kind !== 'instance') throw new Error('the card did not become a component');
  const secondCopy = await one(
    { type: 'node.insert', parentId: splitId, slot: second, definitionId: placed.definitionId },
    'Seed second copy'
  );
  const after = (await api.snapshot()).state.pages[page.id];
  return {
    page: page.id,
    split: splitId,
    first,
    second,
    firstCopy,
    secondCopy,
    firstKids: after.nodes[splitId].slots?.[first] ?? [],
    secondKids: after.nodes[splitId].slots?.[second] ?? []
  };
});
console.log('seeded', JSON.stringify(seeded));
if (!seeded.firstKids.includes(seeded.firstCopy) || !seeded.secondKids.includes(seeded.secondCopy))
  throw new Error('the two copies are not one on each side');
await pause(2500);
await openInspector(win);

const TREE = '[role="tree"][aria-label="Layers"]';
const nodeRow = (id) => win.locator(`${TREE} [role="treeitem"][data-node="${id}"]`);
const rowNamed = (text) => win.locator(`${TREE} [role="treeitem"]`, { hasText: text }).first();
const slotRow = (slot) => win.locator(`${TREE} [role="treeitem"][data-slot="${slot}"][data-placement="${seeded.split}"]`).first();
const findBox = () => win.locator('input[aria-controls="layers-view-tree"]').first();
const clearSelection = async () => {
  await win.keyboard.press('Escape');
  await win.keyboard.press('Escape');
  await win.keyboard.press('Escape');
  await pause(300);
};
const previewAt = async (size) => {
  await win.locator('.toolbar').getByRole('radio', { name: size, exact: true }).click();
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(900);
};
/**
 * The sidebar's width from its seam's keys, never a drag (the preview's own width grips sit beside it): `widest` takes it
 * to its 420px maximum, `narrowest` to its 200px minimum, and `default` back to 260px (the seam's double-click).
 */
const sidebarAt = async (to) => {
  const handle = win.locator('.seam.left .resizer');
  if (to === 'default') await handle.dispatchEvent('dblclick');
  else {
    await handle.focus();
    await win.keyboard.press(to === 'widest' ? 'End' : 'Home');
  }
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await pause(500);
  const w = await win
    .locator('.side-panel')
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const want = { widest: 420, narrowest: 200, default: 260 }[to];
  if (Math.abs(w - want) > 2) throw new Error(`the sidebar is ${w}px wide, not ${want}px`);
};
const blur = () => win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
/** The Split layout open in Layers, scrolled to, with the canvas showing it (picked once, then let go). */
const showSplit = async () => {
  await openRail('Layers');
  await win.locator(TREE).waitFor();
  await nodeRow(seeded.split).scrollIntoViewIfNeeded();
  await nodeRow(seeded.split).click();
  await pause(900);
  if ((await nodeRow(seeded.split).getAttribute('aria-expanded')) === 'false') await nodeRow(seeded.split).locator('.tree-toggle').click();
  await pause(300);
  await clearSelection();
  await blur();
  await nodeRow(seeded.split).scrollIntoViewIfNeeded();
};

// 1. The layout open in Layers, nothing picked: parts, the places for content and what they hold.
await showSplit();
await shot('split-open', `${TREE} [data-slot="${seeded.second}"]`, { themes: THEMES });

// 2. Hovering the second side's column part, then the second side's place for content: what the page shows of each.
await shot('hover-column', `${TREE} [data-slot="${seeded.second}"]`, {
  prepare: async () => {
    await rowNamed('Secondary column').hover();
    await pause(400);
  }
});
await shot('hover-slot', `${TREE} [data-slot="${seeded.second}"]`, {
  prepare: async () => {
    await slotRow(seeded.second).hover();
    await pause(400);
  }
});

// 3. Styling the right side: its column part selected.
await rowNamed('Secondary column').click();
await pause(900);
await shot('column-selected', `${TREE} .layer-part.selected`);

// 4. Putting something on that side: its place for content picked for Insert.
await slotRow(seeded.second).click();
await pause(900);
await shot('slot-picked', `${TREE} [data-slot="${seeded.second}"][aria-selected="true"]`, { themes: THEMES });

// 4b. The same picked from the keyboard: focus on the row, its ring and its selection together.
await shot('slot-picked-focus', `${TREE} [data-slot="${seeded.second}"][aria-selected="true"]`, {
  prepare: async () => {
    await win.mouse.move(1435, 895);
    await slotRow(seeded.second).focus();
    await win.keyboard.press('ArrowUp');
    await win.keyboard.press('ArrowDown');
    await pause(300);
  }
});
await clearSelection();

// 5. The card's second copy selected from the tree: which side it is on, in the tree and the path at the window's foot.
await nodeRow(seeded.secondCopy).click();
await pause(1200);
await shot('second-copy-selected', `${TREE} [data-node="${seeded.secondCopy}"][aria-selected="true"]`);

// 6. A long tree: every branch of the layout open, the second copy selected.
for (const id of [...seeded.firstKids, ...seeded.secondKids]) {
  const r = nodeRow(id);
  if ((await r.count()) && (await r.getAttribute('aria-expanded')) === 'false') await r.locator('.tree-toggle').click();
  await pause(120);
}
await nodeRow(seeded.secondCopy).scrollIntoViewIfNeeded();
await shot('long-tree', `${TREE} [data-node="${seeded.secondCopy}"][aria-selected="true"]`);
for (const id of [...seeded.firstKids, ...seeded.secondKids]) {
  const r = nodeRow(id);
  if ((await r.count()) && (await r.getAttribute('aria-expanded')) === 'true') await r.locator('.tree-toggle').click();
  await pause(80);
}

// 7. Finding the second copy: a search for the shared heading, the second match selected.
await findBox().click();
await findBox().fill('pain de campagne');
await pause(900);
await nodeRow(seeded.secondCopy).click();
await pause(1200);
await shot('find-second-copy', `${TREE} [data-node="${seeded.secondCopy}"][aria-selected="true"]`, { themes: THEMES });

// 7b. The same search at a more generous sidebar, in dark.
await sidebarAt('widest');
await shot('find-wide', `${TREE} [data-node="${seeded.secondCopy}"][aria-selected="true"]`, { themes: ['dark'] });
await sidebarAt('default');
await findBox().fill('');
await pause(600);
await blur();

// 8. Phone: the sides stack. The second side's place for content picked, then the second copy selected.
await clearSelection();
await previewAt('Phone');
await showSplit();
await slotRow(seeded.second).click();
await pause(1200);
await shot('phone-slot-picked', `${TREE} [data-slot="${seeded.second}"][aria-selected="true"]`);
await clearSelection();
await nodeRow(seeded.secondCopy).click();
await pause(1200);
await shot('phone-second-copy', `${TREE} [data-node="${seeded.secondCopy}"][aria-selected="true"]`);
await rowNamed('Secondary column').click();
await pause(1000);
await shot('phone-column-selected', `${TREE} .layer-part.selected`);
await clearSelection();
await previewAt('Desktop');

// 9. The narrowest sidebar (200px): the layout open and its second side picked.
await showSplit();
await sidebarAt('narrowest');
await slotRow(seeded.second).click();
await pause(900);
await shot('narrow-slot-picked', `${TREE} [data-slot="${seeded.second}"][aria-selected="true"]`);
await sidebarAt('default');
await clearSelection();

await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`layers slot landmarks design capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
