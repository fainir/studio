// Design capture harness for a WordPress migration's review and its immediate result (#5953): a Business project takes
// an export of 12 posts and 7 pages whose About and Contact pages land at the starter's own /about/ and /contact/, with
// four photographs missing (one of them shown in two posts). It captures the review as it opens, after About is chosen
// to replace the starter's page and Contact kept as a page of its own, the result that follows, and a small, clean
// export's review for contrast, each in a short (1280 × 800) and a tall window, light and dark. Opt-in only, never part
// of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/wordpress-migration-review.mjs
//
// The export goes through the app's own seams: a real file answered to Import's chooser, read by
// project.reviewContentImport and imported by commitPostImport. Each capture is verified after it settles; a state that
// did not render throws instead of writing a plausible-looking wrong image. Files are named `{state}--{theme}.png`,
// cropped to the dialog.
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerChoosers, launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('wordpress migration review capture harness: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'wordpress-migration-review');
mkdirSync(OUT, { recursive: true });
const THEMES = ['light', 'dark'];
const SHORT = { width: 1280, height: 800 };
// Tall enough that the dialog shows most of what it holds without scrolling.
const TALL = { width: 1280, height: 1800 };
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'unit', 'fixtures', 'posts-import', 'wordpress', 'export.xml');

const { WORK, cleanup } = scratch('wordpress-migration-review');
const { app, win, errors } = await launch(WORK);
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const modal = win.locator('.modal');

async function setTheme(theme) {
  await win.emulateMedia({ colorScheme: theme });
  await pause(250);
}
async function setWindow(size) {
  await win.setViewportSize(size);
  await pause(400);
}
/** Capture the dialog once `check` (a locator) is visible, in each theme. */
async function shot(state, check, { themes = THEMES } = {}) {
  for (const theme of themes) {
    await setTheme(theme);
    await win.mouse.move(4, 4);
    await pause(200);
    const visible = await check.isVisible().catch(() => false);
    if (!visible) {
      await win.screenshot({ path: join(OUT, `debug-${state}--${theme}.png`) }).catch(() => {});
      throw new Error(`state "${state}" (${theme}) did not render its check; refusing to write (see debug-${state}--${theme}.png)`);
    }
    const path = join(OUT, `${state}--${theme}.png`);
    await modal.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await setTheme('light');
}
const body = () => modal.locator('.modal-body');
const scrollBody = (to) => body().evaluate((b, y) => b.scrollTo(0, y === 'end' ? b.scrollHeight : y), to);
/** Wait until the review is not being read again: its status line says nothing. */
async function settled() {
  await win.waitForFunction(() => !document.querySelector('[data-testid="post-import-status"]')?.textContent?.trim(), null, {
    timeout: 60000
  });
  await pause(400);
}

// ---- Fixtures ----
// The fixture's export (three posts, About us, a post in the trash), grown to the issue's site: 12 posts (three drafts)
// and seven pages (one a draft), Contact at the starter's /contact/. No uploads folder, so its four pictures are missing.
const base = readFileSync(FIXTURE, 'utf8');
const end = base.lastIndexOf('</channel>');
const item = ({ title, slug, id, date, status = 'publish', type = 'post', body, cats = [] }) => `
	<item>
		<title><![CDATA[${title}]]></title>
		<link>https://riverside.example/${type === 'page' ? '' : `${date.slice(0, 7).replace('-', '/')}/`}${slug}/</link>
		<dc:creator><![CDATA[sam]]></dc:creator>
		<content:encoded><![CDATA[${body}]]></content:encoded>
		<wp:post_id>${id}</wp:post_id>
		<wp:post_date><![CDATA[${date} 09:00:00]]></wp:post_date>
		<wp:post_name><![CDATA[${slug}]]></wp:post_name>
		<wp:status><![CDATA[${status}]]></wp:status>
		<wp:post_type><![CDATA[${type}]]></wp:post_type>
		${cats.map((c) => `<category domain="category" nicename="${c.toLowerCase()}"><![CDATA[${c}]]></category>`).join('\n\t\t')}
	</item>`;
const posts = [
  ['Autumn bread club', 'autumn-bread-club', '2019-09-04', 'publish', ['News']],
  ['Our new rye loaf', 'new-rye-loaf', '2019-10-11', 'publish', ['News']],
  ['Market day at the riverside', 'market-day', '2019-11-02', 'publish', ['Workshops']],
  ['Closed for the holidays', 'closed-holidays', '2019-12-20', 'publish', ['News']],
  ['Meet Aroha, our new pastry chef', 'meet-aroha', '2020-01-15', 'publish', ['News']],
  ['Croissant lamination, step by step', 'croissant-lamination', '2020-02-03', 'publish', ['Workshops']],
  ['Hot cross buns are back', 'hot-cross-buns', '2020-03-28', 'publish', ['News']],
  ['Wholesale orders', 'wholesale-orders', '2020-04-09', 'draft', ['News']],
  ['Gluten-free trials', 'gluten-free-trials', '2020-05-14', 'draft', ['Workshops']]
].map(([title, slug, date, status, cats], i) =>
  item({ title, slug, id: 40 + i, date, status, cats, body: `<p>${title}. A short note from the bakery.</p>` })
);
const pages = [
  ['Contact', 'contact', 'publish', '<p>Find us at 12 River Road. Call 555 0134.</p>'],
  ['Open days', 'open-days', 'publish', '<p>We open the bakery to visitors on the first Saturday of each month.</p>'],
  ['Catering', 'catering', 'publish', '<p>Bread and cakes for your event.</p>'],
  ['Directions', 'directions', 'publish', '<p>Follow the river path from the station.</p>'],
  ['Meet the bakers', 'meet-the-bakers', 'publish', '<p>Sam, Aroha and the early shift.</p>'],
  ['Christmas orders', 'christmas-orders', 'draft', '<p>Order your Christmas cake by December 10.</p>']
].map(([title, slug, status, body], i) => item({ title, slug, id: 80 + i, date: '2019-01-01', status, type: 'page', body }));
const site = join(WORK, 'riverside');
mkdirSync(site, { recursive: true });
const exportXml = join(site, 'export.xml');
writeFileSync(exportXml, `${base.slice(0, end)}${[...posts, ...pages].join('\n')}\n${base.slice(end)}`);
// A small, clean export: two posts, nothing missing, no page in the way.
const clean = join(WORK, 'clean');
mkdirSync(clean, { recursive: true });
const cleanXml = join(clean, 'export.xml');
const head = base.slice(0, base.indexOf('<item>'));
writeFileSync(
  cleanXml,
  `${head}${[
    item({ title: 'Our first loaf', slug: 'first-loaf', id: 501, date: '2021-02-01', body: '<p>It rose.</p>', cats: ['News'] }),
    item({ title: 'Opening hours', slug: 'opening-hours', id: 502, date: '2021-03-01', body: '<p>Seven till two.</p>', cats: ['News'] })
  ].join('\n')}\n</channel>\n</rss>\n`
);

// ---- Project ----
const made = await win.evaluate((o) => window.builder.projects.create(o), {
  name: 'Riverside Bakery',
  parentDir: join(WORK, 'sites'),
  starter: 'business',
  sampleImages: false
});
if (!made.ok) throw new Error(`project creation failed: ${made.message ?? JSON.stringify(made)}`);
await win.waitForSelector('.editor', { timeout: 90000 });
await pause(1500);
const contentTab = win.locator('.rail [aria-label="Content"]');
if ((await contentTab.getAttribute('aria-pressed')) !== 'true') await contentTab.click();
await pause(400);
const panel = win.locator('.posts-panel');
const importDialog = win.getByRole('dialog', { name: 'Import', exact: true });
async function review(file) {
  await answerChoosers(app, [{ dialog: 'open', selection: 'file', paths: [file] }]);
  const headBtn = panel.getByTestId('posts-import');
  if (await headBtn.isVisible().catch(() => false)) await headBtn.click();
  else {
    await panel
      .getByRole('button', { name: / options$/ })
      .first()
      .click();
    await win.getByRole('menuitem', { name: /^Import…/ }).click();
  }
  await importDialog.waitFor({ timeout: 10000 });
  await importDialog.getByRole('button', { name: 'Choose a file…' }).click();
  await importDialog.waitFor({ state: 'detached', timeout: 60000 });
  await modal.waitFor({ timeout: 60000 });
  await settled();
}

// ---- A small, clean export: the review stays simple ----
await setWindow(SHORT);
await review(cleanXml);
await shot('clean-review', modal.getByTestId('post-import-confirm'));
await win.keyboard.press('Escape');
await modal.waitFor({ state: 'detached', timeout: 10000 });
await pause(300);

// ---- The migration's review, as it opens ----
await review(exportXml);
const confirm = modal.getByTestId('post-import-confirm');
await shot('review-open', confirm);
await setWindow(TALL);
await scrollBody(0);
await shot('review-open-tall', confirm);

// ---- About replaces the starter's page, Contact stays a page of its own ----
const starters = modal.getByTestId('post-import-starter-pages');
await starters.getByRole('radio', { name: /Replace the starter’s “About”/ }).click();
await win.waitForFunction(
  () =>
    [...document.querySelectorAll('[data-testid="post-import-starter-pages"] input[type="radio"]')].some(
      (r) => r.checked && /About/.test(r.closest('label')?.textContent ?? '')
    ),
  null,
  { timeout: 60000 }
);
await settled();
const aboutChosen = starters.getByRole('radio', { name: /Replace the starter’s “About”/ });
if (!(await aboutChosen.isChecked())) throw new Error('choosing to replace About did not hold');
await scrollBody(0);
await shot('review-decided-tall', aboutChosen);
await setWindow(SHORT);
await starters.scrollIntoViewIfNeeded();
await pause(300);
await shot('review-decided', aboutChosen);
// The missing pictures, opened as the issue's author did.
await setWindow(TALL);
const showPictures = modal.locator('.post-import-missing summary, [data-testid="post-import-missing"] summary').first();
if (await showPictures.count()) {
  await showPictures.click();
  await pause(300);
}
await modal.locator('#post-import-missing').scrollIntoViewIfNeeded();
await pause(300);
await shot('review-pictures-tall', modal.locator('#post-import-missing'), { themes: ['light'] });

// ---- Imported: the result ----
await setWindow(SHORT);
await confirm.click();
const lead = modal.getByTestId('post-import-result-lead');
await lead.waitFor({ timeout: 120000 });
await pause(800);
await shot('result-open', lead);
await setWindow(TALL);
await scrollBody(0);
await shot('result-open-tall', lead);
await scrollBody('end');
await pause(300);
await shot('result-end-tall', modal.getByRole('button', { name: /^Undo import/ }), { themes: ['light'] });

// ---- Verify ----
await app.close();
const pngs = readdirSync(OUT).filter((f) => f.endsWith('.png') && !f.startsWith('debug-'));
const missingFiles = written.filter((p) => !pngs.includes(p.split('/').pop()));
if (missingFiles.length) throw new Error(`missing captures: ${missingFiles.join(', ')}`);
if (errors.length) console.log('page errors:', errors);
console.log(`${written.length} captures in ${OUT}`);
cleanup?.();
rmSync(WORK, { recursive: true, force: true });
