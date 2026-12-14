// Design capture for a site in several languages (#5927): each page's versions in Pages, and Translation review and
// Language in Page settings, through the round trip of checking a translation against its changed source. Opt-in only,
// never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/page-languages.mjs
//
// Drives the real (built) app and writes `{state}--{theme}.png`. Two sites: a busier one in four languages (English
// with French, German and Spanish versions of Home, About and Contact, some of them drafts, a long translated title and
// a nested address) and a bilingual one; plus the single-language case before any version exists. Every capture checks
// its state on screen after it settles and throws rather than writing a wrong image.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('page languages capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'page-languages');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-langs-')));
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const WIDE = { width: 1440, height: 900 };
const LAPTOP = { width: 1100, height: 700 };

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
// A capture that fails says what the page threw on the way, which is usually why.
process.on('exit', (code) => code && errors.length && console.log('page errors:\n' + errors.join('\n')));
await win.setViewportSize(WIDE);
await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const panel = win.locator('.side-panel-view:not([hidden])');
const row = (title) => panel.locator('[data-page]', { hasText: title }).first();
const inspector = win.locator('#dock-panel-inspect');

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
}

/** The rail and sidebar, plus a strip of canvas so the panel's edge reads. */
async function panelClip() {
  const box = await win.locator('.side-panel').boundingBox();
  const size = win.viewportSize();
  return { x: 0, y: 0, width: Math.ceil(box.x + box.width + 16), height: size.height };
}

/** Capture a state; `check` must be visible at the moment of capture. `full` takes the whole window. */
async function shot(state, check, themes = BOTH, { full = true, keepPointer = false } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    if (!keepPointer) await win.mouse.move(win.viewportSize().width / 2, win.viewportSize().height - 20);
    await pause(200);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, ...(full ? {} : { clip: await panelClip() }) });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}

const apply = async (operations, label) => {
  const r = await win.evaluate(({ operations, label }) => window.builder.project.apply({ operations }, { label }), { operations, label });
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error ?? r)}`);
  return r;
};
const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
async function pageId(title) {
  const { state } = await snapshot();
  const p = Object.values(state.pages).find((x) => x.title === title);
  if (!p)
    throw new Error(
      `no page titled ${title}: ${Object.values(state.pages)
        .map((x) => x.title)
        .join(', ')}`
    );
  return p.id;
}
async function ensurePage(title, route, parentTitle) {
  const { state } = await snapshot();
  const p = Object.values(state.pages).find((x) => x.title === title);
  if (p) return p.id;
  const after = parentTitle ? await pageId(parentTitle) : undefined;
  const r = await apply(
    [{ type: 'page.create', title, route, layoutId: 'intro', ...(after ? { afterPageId: after } : {}) }],
    `Add ${title}`
  );
  return r.results?.[0]?.pageId ?? (await pageId(title));
}
/** A version of `title` in another language, copied, linked and placed at `route` in one step, as Add translation does. */
async function translate(title, language, newTitle, route, draft = false) {
  await apply(
    [
      {
        type: 'page.duplicate',
        pageId: await pageId(title),
        title: newTitle,
        ...(draft ? { draft: true } : {}),
        translation: { language, route }
      }
    ],
    `Add ${language} version of ${title}`
  );
}

/**
 * Change words a visitor reads on a page: the first text that contains `from`, in a placement's property or an element's
 * own text, so the change shows on the canvas. Falls back to the page's description when no such text is found.
 */
async function editWords(title, from, to) {
  const { state } = await snapshot();
  const page = state.pages[await pageId(title)];
  const owner = { kind: 'page', id: page.id };
  for (const [nodeId, node] of Object.entries(page.nodes ?? {})) {
    for (const [prop, value] of Object.entries(node.props ?? {})) {
      const json = JSON.stringify(value);
      if (!json?.includes(from)) continue;
      await apply([{ type: 'instance.setProp', owner, nodeId, prop, value: JSON.parse(json.split(from).join(to)) }], `Edit ${title}`);
      return 'body';
    }
    const text = node.text ?? node.content?.text;
    if (text !== undefined && JSON.stringify(text).includes(from)) {
      await apply(
        [{ type: 'node.setContent', owner, nodeId, field: 'text', value: JSON.parse(JSON.stringify(text).split(from).join(to)) }],
        `Edit ${title}`
      );
      return 'body';
    }
  }
  await apply([{ type: 'page.update', pageId: page.id, description: to }], `Edit ${title}`);
  return 'description';
}

async function newProject(name) {
  const dir = join(WORK, 'sites', name.toLowerCase().replace(/\s+/g, '-'));
  mkdirSync(dir, { recursive: true });
  if (
    await win
      .locator('.editor')
      .isVisible()
      .catch(() => false)
  ) {
    await win.evaluate(() => window.builder.projects.close());
    await win.waitForSelector('.welcome');
  }
  await win.evaluate(({ name, dir }) => window.builder.projects.create({ name, parentDir: dir, starter: 'business', sampleImages: true }), {
    name,
    dir
  });
  await win.waitForSelector('.editor');
  await frame.locator('h1').first().waitFor({ timeout: 120000 });
  await pause(1500);
  if ((await win.locator('.rail [aria-label="Pages"]').getAttribute('aria-pressed')) !== 'true')
    await win.locator('.rail [aria-label="Pages"]').click();
  await pause(300);
}

/** Open a page, then its Page settings from its row's menu, as an author does; Language opened when asked. */
async function openSettings(title, { language = false } = {}) {
  await row(title).click();
  await pause(900);
  await row(title).click({ button: 'right' });
  await pause(300);
  await win.getByRole('menuitem', { name: 'Page settings' }).click();
  await pause(700);
  if (language) {
    const head = inspector.locator('.section-head', { hasText: 'Language' }).first();
    await head.waitFor();
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
    await pause(300);
  }
}

// ---- Site one: four languages ----
await newProject('Fieldwork Journal');
const { state: start } = await snapshot();
console.log('starter pages:', start.site.pageOrder.map((id) => `${start.pages[id].title} ${start.pages[id].route}`).join(' | '));
await ensurePage('About', '/about/');
await ensurePage('Contact', '/contact/');
// A nested address: a page inside About, with a German version inside Über uns.
await ensurePage('Our team', '/about/team/', 'About');

// The single-language case, before any version exists: Contact's Language section.
await openSettings('Contact', { language: true });
await shot('single-language', '[data-section="page-language"]', LIGHT);

await translate('Home', 'fr', 'Accueil', '/fr/');
await translate('About', 'fr', 'À propos de notre atelier et de sa méthode', '/fr/a-propos/');
await translate('Contact', 'fr', 'Nous contacter', '/fr/contact/');
await translate('Home', 'de', 'Startseite', '/de/');
await translate('About', 'de', 'Über uns', '/de/ueber-uns/', true);
await translate('Contact', 'de', 'Kontakt', '/de/kontakt/');
await translate('Our team', 'de', 'Unser Redaktionsteam', '/de/ueber-uns/team/', true);
await translate('Home', 'es', 'Inicio', '/es/', true);
await translate('About', 'es', 'El estudio', '/es/estudio/', true);
await translate('Contact', 'es', 'Contacto', '/es/contacto/', true);
// English changed after the versions were made: Home's and Contact's other versions need review against it.
await apply(
  [{ type: 'page.update', pageId: await pageId('Home'), description: 'Room by room, what we learn on every project.' }],
  'Edit Home'
);
console.log('contact edited in its', await editWords('Contact', 'two working days', 'one working day'));
await pause(1200);

// Home open, the page itself in the Inspector: every version in Pages at once.
await openSettings('Home', { language: true });
await shot('four-home', '[data-page][aria-selected="true"]');

// The French contact page open for review: Translation review and Language together.
await openSettings('Nous contacter', { language: true });
await shot('four-review', '[data-section="page-translation-review"]');

// Finding the German draft: a find by language and status.
const find = panel.locator('.pages-find input');
await find.click();
await find.fill('german draft');
await pause(400);
await shot('four-find-german', '[data-page]', LIGHT, { full: false });
await win.keyboard.press('Escape');
await pause(300);

// Keyboard: focus moved down the tree from the open page.
await row('Nous contacter').click();
await pause(600);
await win.keyboard.press('ArrowDown');
await pause(400);
await win.keyboard.press('ArrowDown');
await pause(600);
await shot('four-keyboard', '[data-page]:focus-visible', BOTH, { full: false, keepPointer: true });

// A laptop-size window: the French contact page under review, then its changed English source opened from there.
await win.setViewportSize(LAPTOP);
await pause(800);
await openSettings('Nous contacter', { language: true });
await shot('laptop-review', '[data-section="page-translation-review"]', LIGHT);
await inspector.locator('[data-translation-review]').first().click();
await pause(1500);
await shot('laptop-source', '[data-page][aria-selected="true"]:has-text("Contact")', LIGHT);
// Further down the source's settings: the versions waiting on it, and Language with every version listed.
const head = inspector.locator('.section-head', { hasText: 'Language' }).first();
await head.waitFor();
if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
await pause(300);
await inspector.locator('[data-section="page-language"]').scrollIntoViewIfNeeded();
await pause(400);
await shot('laptop-source-language', '[data-section="page-language"]', LIGHT);
// Back to the review just left, from the source's header.
const back = inspector.locator('[data-back-to-review]');
if (await back.isVisible().catch(() => false)) {
  await back.click();
  await pause(1500);
  await shot('laptop-back', '[data-page][aria-selected="true"]:has-text("Nous")', LIGHT);
}
await win.setViewportSize(WIDE);
await pause(600);

// The English source at full size: what is waiting on it.
await openSettings('Contact', { language: true });
await shot('four-source', '[data-page][aria-selected="true"]', LIGHT);

// Pages that need review, from the line under Find.
const filter = panel.locator('.pages-review-filter');
if (await filter.isVisible().catch(() => false)) {
  await filter.click();
  await pause(500);
  await shot('four-review-filter', '[data-page]', LIGHT, { full: false });
  await win.keyboard.press('Escape');
  await panel.locator('.pages-find input').fill('');
  await pause(300);
}

// A folded section still says how much review it holds.
const fold = row('Startseite').locator('.page-fold');
if (await fold.isVisible().catch(() => false)) {
  await fold.click();
  await pause(500);
  await shot('four-folded', '[data-page]', LIGHT, { full: false });
  await fold.click();
  await pause(400);
}

// The French contact page marked up to date: it says so and offers the next page waiting for review.
await openSettings('Nous contacter');
await inspector.locator('#page-translation-up-to-date').click();
await pause(1200);
await shot('four-marked', '[data-section="page-translation-review"]', BOTH);

// On to the next review from there: the German contact page, corrected and then marked up to date. Its correction
// leaves the other versions to check against it, which the section goes on to.
const nextReview = inspector.locator('[data-next-review]');
if (await nextReview.isVisible().catch(() => false)) {
  await nextReview.click();
  await pause(1200);
  console.log('kontakt edited in its', await editWords('Kontakt', 'two working days', 'one working day'));
  await pause(800);
  await inspector.locator('#page-translation-up-to-date').click();
  await pause(1200);
  await shot('four-marked-edited', '[data-section="page-translation-review"]', LIGHT);
}

// ---- Site two: bilingual, five pages ----
await newProject('Harbour Lane Studio');
// Five pages: Home, About and Contact in English, and French versions of Home and About.
await translate('Home', 'fr', 'Accueil', '/fr/');
await translate('About', 'fr', 'À propos', '/fr/a-propos/');
await openSettings('About', { language: true });
await shot('bilingual', '[data-page][aria-selected="true"]', BOTH);

await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`page languages capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
