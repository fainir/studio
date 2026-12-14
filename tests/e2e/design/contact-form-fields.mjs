// Design capture for a Contact form's questions in the Inspector: the closed list of questions, one question open with
// its answers, and how the open question sits beside the page at phone scale and in a small window. Drives the real
// built app through the Business starter's Contact page with the four-field form it starts with, then an eight-question
// project enquiry (a budget dropdown, six services with a renamed answer, a choice of ways to meet, wrapped labels),
// and writes one PNG per state and theme. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 DESIGN_CAPTURE_DIR=/abs/out node tests/e2e/design/contact-form-fields.mjs
//
// Every fixture goes through the app's own edit seam (project.apply). Each capture is verified after it settles; a
// state that did not render throws instead of writing a plausible-looking wrong image. Files are named
// `form-{state}--{theme}.png`.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createProject, launch, openInspector } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('contact form fields capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR;
if (!OUT || !isAbsolute(OUT)) throw new Error('DESIGN_CAPTURE_DIR must be an absolute path outside the repository');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-design-form-fields-')));
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const DARK = ['dark'];

const { app, win, errors } = await launch(WORK);
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const insp = win.locator('#dock-panel-inspect');
const frame = await createProject(win, { name: 'Moss & Tide Architecture', parentDir: join(WORK, 'sites'), starter: 'business' });

async function until(check, what, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await pause(150);
  }
}

/** Scroll the Inspector so `target`'s top sits `below` px under whatever sticks to the top of the scroller. */
async function scrollTo(target, below = 12) {
  await target.first().evaluate((el, below) => {
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (!box) return;
    const head = box.querySelector('.insp-head');
    const stuck = head ? head.getBoundingClientRect().bottom : box.getBoundingClientRect().top;
    box.scrollTop += el.getBoundingClientRect().top - stuck - below;
    // An open row's head held under the header covers its own settings too: go back up by what it covers.
    const held = el.closest('.list-editor-item[data-open]')?.querySelector(':scope > .list-editor-head');
    if (held && held !== el && !held.contains(el)) {
      const over = held.getBoundingClientRect().bottom + below - el.getBoundingClientRect().top;
      if (over > 0) box.scrollTop -= over;
    }
  }, below);
  await pause(250);
}

/** Whether `target` shows whole below everything held at the top of the Inspector. */
async function clearOfHeads(target) {
  return await target.first().evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const heads = [
      document.querySelector('.insp-head'),
      el.closest('.list-editor-item[data-open]')?.querySelector(':scope > .list-editor-head')
    ];
    return heads.every((h) => !h || h.getBoundingClientRect().bottom <= top);
  });
}

/** Where the held heads sit, for the run's notes. */
async function heldMetrics() {
  return await win.evaluate(() => {
    const ih = document.querySelector('.insp-head')?.getBoundingClientRect();
    const lh = document.querySelector('.insp .list-editor-item[data-open] > .list-editor-head')?.getBoundingClientRect();
    return { inspHeadBottom: ih?.bottom, listHeadTop: lh?.top, listHeadHeight: lh?.height, gap: lh && ih ? lh.top - ih.bottom : null };
  });
}

/**
 * Capture a state in the given themes; `verify` must hold at the moment of capture. `area` is the dock (the Inspector
 * column, its whole height) or the whole window, for how the panel sits beside the page.
 */
async function shot(state, verify, { themes = BOTH, area = 'dock', pointer = true } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme });
    await pause(350);
    if (pointer) await win.mouse.move(2, 2);
    await pause(150);
    if (!(await verify().catch(() => false))) {
      await win.screenshot({ path: join(OUT, `debug-${state}--${theme}.png`) }).catch(() => {});
      throw new Error(`state "${state}" (${theme}) did not render; refusing to write (see debug-${state}--${theme}.png)`);
    }
    const path = join(OUT, `form-${state}--${theme}.png`);
    if (area === 'window') await win.screenshot({ path });
    else {
      const dock = await win.locator('.dock').boundingBox();
      if (!dock) throw new Error(`state "${state}" (${theme}) has no dock; refusing to write`);
      await win.screenshot({ path, clip: dock });
    }
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light' });
  await pause(150);
}

const apply = (operations, label = 'Seed') =>
  win.evaluate(
    async ({ operations, label }) => {
      const r = await window.builder.project.apply({ operations }, { label });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r;
    },
    { operations, label }
  );
const snapshot = () => win.evaluate(async () => (await window.builder.project.snapshot()).state);
const device = (name) => win.locator(`.toolbar .segmented[aria-label="Preview width"] [role="radio"][aria-label="${name}"]`);
const fields = () => insp.locator('[data-list="fields"]').first();
const rows = () => fields().locator(':scope .list-editor > .list-editor-item');
const head = (id) => insp.locator(`#list-head-${id}`);
const inView = async (locator) => {
  const dock = await win.locator('.dock').boundingBox();
  const box = await locator.first().boundingBox();
  return !!dock && !!box && box.height > 0 && box.y >= dock.y && box.y + box.height <= dock.y + dock.height;
};

// ---- The Contact page's form ----
await win.locator('.toolbar-page').click();
await win.locator('[role^="menuitem"]', { hasText: 'Contact' }).first().click();
await until(async () => /contact/.test(await frame.locator('html').evaluate(() => location.pathname)), 'the Contact page', 60000);
await pause(2000);
// The starter's Contact page has its form; a starter without one gets it from Insert.
if ((await frame.locator('form.so-form__form').count()) === 0) {
  await win.getByRole('button', { name: 'Insert', exact: true }).click();
  await win.getByRole('button', { name: 'Contact form' }).click();
}
await frame.locator('form.so-form__form').first().waitFor({ state: 'attached', timeout: 90000 });
await pause(800);
await win.evaluate(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('section:')) localStorage.removeItem(k);
  localStorage.setItem('section:content', '1');
});
if (
  !(await win
    .locator('[role="tree"][aria-label="Layers"]')
    .first()
    .isVisible()
    .catch(() => false))
)
  await win.locator('.rail [aria-label="Layers"]').click();
await win.locator('[role="tree"][aria-label="Layers"] .list-item', { hasText: 'Contact form' }).first().click();
await openInspector(win);
await insp.locator('.insp-name h3', { hasText: 'Contact form' }).waitFor({ timeout: 30000 });
await fields().waitFor({ timeout: 30000 });
await pause(500);

// ---- 1. The four-field form the starter has ----
await scrollTo(fields());
await shot('four-closed', async () => (await rows().count()) === 4 && (await inView(fields().locator('.insp-add'))));

// The Email question open: a question with no answers, its label, name and settings.
const firstIds = await rows().evaluateAll((els) => els.map((el) => el.querySelector('button.title')?.id.replace('list-head-', '')));
await head(firstIds[1]).click();
await pause(400);
await scrollTo(head(firstIds[1]));
await shot('email-open', async () => (await head(firstIds[1]).getAttribute('aria-expanded')) === 'true', { themes: LIGHT });
await head(firstIds[1]).click();
await pause(300);

// ---- 2. An eight-question project enquiry ----
const s = await snapshot();
const contact = Object.values(s.pages).find((p) => /contact/i.test(p.route ?? '') || /contact/i.test(p.title ?? ''));
const node = Object.values(contact.nodes).find(
  (n) => n.kind === 'instance' && s.components[n.definitionId]?.componentId === 'contact.form'
);
if (!node) throw new Error('no contact form on the Contact page');
const choice = (id, label, value = label) => ({ id, label, value });
await apply([
  {
    type: 'instance.setProp',
    owner: { kind: 'page', id: contact.id },
    nodeId: node.id,
    prop: 'fields',
    value: [
      { id: 'f-name', label: 'Name', name: 'name', type: 'text', required: true },
      { id: 'f-email', label: 'Email', name: 'email', type: 'email', required: true },
      { id: 'f-phone', label: 'Phone', name: 'phone', type: 'tel', required: false },
      {
        id: 'f-budget',
        label: 'Project budget',
        name: 'project-budget',
        type: 'select',
        required: true,
        options: [
          choice('b1', 'Under £50,000'),
          choice('b2', '£50,000 to £150,000'),
          choice('b3', '£150,000 to £400,000'),
          choice('b4', 'Over £400,000')
        ]
      },
      {
        id: 'f-services',
        label: 'Which services would you like to discuss?',
        name: 'which-services-would-you-like-to-discuss',
        type: 'checkboxes',
        required: true,
        hint: 'Pick every service that could be relevant to you.',
        options: [
          choice('s1', 'Architectural drawings'),
          choice('s2', 'Interior design'),
          choice('s3', 'Planning permission and council submissions'),
          choice('s4', 'On-site supervision'),
          choice('s5', 'Other'),
          choice('s6', 'Personal design consultation', 'Consultation')
        ]
      },
      {
        id: 'f-meet',
        label: 'How would you like to meet?',
        name: 'how-would-you-like-to-meet',
        type: 'choice',
        required: true,
        options: [choice('m1', 'Online'), choice('m2', 'On site'), choice('m3', 'At the studio')]
      },
      { id: 'f-start', label: 'When would you like to start?', name: 'start', type: 'date', required: false },
      { id: 'f-message', label: 'Tell us about your project', name: 'message', type: 'textarea', required: true }
    ]
  }
]);
await until(async () => (await rows().count()) === 8, 'eight questions');
await pause(600);

await scrollTo(fields());
await shot('eight-closed', async () => (await rows().count()) === 8 && (await inView(head('f-message'))));

// The pointer over a closed question.
await head('f-budget').hover();
await pause(250);
await shot('eight-hover', async () => await head('f-budget').evaluate((el) => el.matches(':hover')), {
  themes: LIGHT,
  pointer: false
});

// ---- 3. The services question open ----
await head('f-services').click();
await pause(500);
const services = insp.locator('#list-item-f-services');
const choices = services.locator('.choices-editor');
await scrollTo(head('f-services'));
await shot(
  'services-open',
  async () => (await head('f-services').getAttribute('aria-expanded')) === 'true' && (await services.isVisible())
);

// Further down the same question: its answers.
await scrollTo(choices, 8);
console.log('held', JSON.stringify(await heldMetrics()));
await shot(
  'services-choices',
  async () =>
    (await choices.locator('.choices-row, li').count()) >= 6 &&
    (await inView(choices.locator('textarea').first())) &&
    (await clearOfHeads(choices))
);

// Keyboard focus on an answer's move down, as a keyboard user reaches it from the answer's label.
await choices.locator('textarea').nth(1).focus();
await win.keyboard.press('Tab');
await win.keyboard.press('Tab');
await pause(200);
await shot(
  'choice-focus',
  async () =>
    await win.evaluate(
      () => /down/i.test(document.activeElement?.getAttribute('aria-label') ?? '') && document.activeElement.matches(':focus-visible')
    ),
  { themes: LIGHT, pointer: false }
);
await win.evaluate(() => document.activeElement?.blur());

// ---- 4. Beside the page at phone scale ----
await device('Phone').click();
await pause(1500);
await frame
  .locator('form.so-form__form')
  .first()
  .scrollIntoViewIfNeeded()
  .catch(() => {});
await scrollTo(choices, 8);
await shot(
  'phone-choices',
  async () =>
    (await win.locator('.toolbar [aria-label="Phone"][aria-checked="true"]').count()) === 1 &&
    (await inView(choices.locator('textarea').first())) &&
    (await clearOfHeads(choices)),
  { themes: LIGHT, area: 'window' }
);
await device('Desktop').click();
await pause(1200);

// ---- 5. A small window: 1100 × 700 ----
await win.setViewportSize({ width: 1100, height: 700 });
await pause(1200);
await scrollTo(choices, 8);
console.log('held compact', JSON.stringify(await heldMetrics()));
await shot('compact-choices', async () => (await inView(choices.locator('textarea').first())) && (await clearOfHeads(choices)), {
  themes: DARK,
  area: 'window'
});
await head('f-services').click();
await pause(400);
await scrollTo(fields());
await shot(
  'compact-closed',
  async () => (await rows().count()) === 8 && (await head('f-services').getAttribute('aria-expanded')) === 'false',
  {
    themes: LIGHT,
    area: 'window'
  }
);

if (errors.length) console.warn('page errors:', errors);
console.log(`DONE ${written.length} files`);
await app.close();
