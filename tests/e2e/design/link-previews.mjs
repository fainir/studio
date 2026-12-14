// Design capture for comparing one story across the SEO view's link previews (#5951): a podcast episode with an
// 84-character search title and a 1536 × 1024 illustration, compared LinkedIn with WhatsApp on a dark wide desktop and
// Slack with Facebook on a light small laptop, with the same headline edit made on each and the way back to the previews
// from the settings. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/link-previews.mjs
//
// Drives the real (built) app, seeds the episode through the same project:apply channel the editor uses, and writes
// `{state}--{theme}.png` at 2x. Every capture is checked on screen after it settles, and a state that did not render
// throws instead of writing a wrong image.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('Link preview capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'link-previews');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-design-share-')));
// Made for this capture, free to use like the starter's own photos.
const PICTURE = join(dirname(fileURLToPath(import.meta.url)), 'link-previews-photos', 'two-microphones.jpg');

const TITLE = 'One paper notebook, three abandoned apps and a decade of field notes with Ada Renner';
const EDITED = 'One paper notebook and a decade of field notes with Ada Renner';
if (TITLE.length !== 84) throw new Error(`the scene's search title is ${TITLE.length} characters, not 84`);

const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: join(WORK, 'userdata'), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
process.on('exit', (code) => code && errors.length && console.log('page errors:', errors.slice(0, 5)));
const cdp = await win.context().newCDPSession(win);
let size = { width: 1440, height: 900 };
const resize = async (width, height) => {
  size = { width, height };
  await win.setViewportSize(size);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await win.waitForTimeout(600);
};
await resize(1440, 900);
await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const view = '.seo-view';
const written = [];
const setTheme = async (theme) => {
  await win.emulateMedia({ colorScheme: theme });
  await pause(300);
};

/** Whether the element's box is wholly inside the view's scroller (a title scrolled half out of sight is not in view). */
const inView = (selector) =>
  win.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const box = (el.closest('.seo-scroll') ?? document.documentElement).getBoundingClientRect();
    return r.height > 0 && r.top >= box.top - 1 && r.bottom <= Math.min(box.bottom, window.innerHeight) + 1;
  }, selector);

/** What the chosen tile says of its card, beside what the stage's sentence says: the two must never disagree. */
const said = () =>
  win.evaluate((v) => {
    const fact = document.querySelector(`${v} .share-pick[aria-selected="true"] .share-pick-fact`)?.textContent?.replace(/^, /, '');
    const sentence = document.querySelector(`${v} .share-sample-cut`)?.textContent;
    return { fact, sentence };
  }, view);

/** Capture the whole window in `theme`; `check` must be visible, and `seen` (when given) in view. */
async function shot(state, theme, check, { seen, hover } = {}) {
  await setTheme(theme);
  if (hover) await win.locator(hover).first().hover({ force: true });
  else await win.mouse.move(size.width - 2, size.height / 2);
  await pause(250);
  const visible = await win
    .locator(check)
    .first()
    .isVisible()
    .catch(() => false);
  if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
  if (seen && !(await inView(seen))) {
    const at = await win.evaluate((s) => {
      const el = document.querySelector(s);
      const box = document.querySelector('.seo-scroll');
      const strip = document.querySelector('.share-picks');
      const r = (e) => e && [Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().bottom)];
      return { el: r(el), scroller: r(box), strip: r(strip), scrollTop: box?.scrollTop };
    }, seen);
    throw new Error(`state "${state}" (${theme}): "${seen}" is not in view (${JSON.stringify(at)}); refusing to write`);
  }
  const { fact, sentence } = await said();
  const titleCut = (f) => /^(title|both) cut/i.test(f);
  const descCut = (f) => /^(description|both) cut/i.test(f);
  if (
    fact &&
    sentence &&
    (titleCut(fact) !== /cuts the title/.test(sentence) || descCut(fact) !== /cuts (the title and )?the description short/.test(sentence))
  )
    throw new Error(`state "${state}" (${theme}): the strip says "${fact}" and the stage "${sentence}"; refusing to write`);
  console.log(`${state}--${theme}: ${fact ?? '-'} | ${sentence ?? '-'}`);
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, ...size, scale: 1 }
  });
  const path = join(OUT, `${state}--${theme}.png`);
  writeFileSync(path, Buffer.from(data, 'base64'));
  written.push(path);
  console.log('wrote', path);
}

const apply = async (operations, label) => {
  const r = await win.evaluate(([ops, l]) => window.builder.project.apply({ operations: ops }, { label: l }), [operations, label]);
  if (!r?.ok) throw new Error(`could not apply "${label}": ${JSON.stringify(r?.error)}`);
  await pause(600);
};
const ID = { Facebook: 'feed', X: 'x', LinkedIn: 'linkedin', WhatsApp: 'messages', Slack: 'chat' };
const card = (name) => `${view} [data-share-sample="${ID[name]}"]`;
const title = (name) => `${card(name)} .share-card-title`;

/**
 * Bring a platform's card up as a person would: its tab in the platform strip where there is one, else its jump link.
 * Throws when neither is on screen.
 */
async function pick(name) {
  const tab = win
    .locator(`${view} .share-preview [role="tab"]`)
    .filter({ has: win.locator('.share-pick-name', { hasText: new RegExp(`^${name}$`) }) });
  if (await tab.count()) await tab.first().click();
  else {
    const jump = win.locator(`${view} .share-jumps button`, { hasText: new RegExp(`^${name}$`) });
    if (!(await jump.count())) throw new Error(`no way to bring up ${name}`);
    await jump.first().click();
  }
  await pause(900);
}

/** Type a headline into the search title, as a person would, without leaving the field. */
async function typeTitle(text) {
  const field = win.locator(`${view} #seo-view-title`);
  await field.scrollIntoViewIfNeeded();
  await field.click();
  await win.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+A`);
  await win.keyboard.type(text, { delay: 2 });
  await pause(900);
}

// ---- The scene: The Open Notebook, a podcast, with episode 6 and its supplied illustration ----
const sites = join(WORK, 'sites');
await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'The Open Notebook', parentDir: dir, starter: 'business', sampleImages: false }),
  sites
);
await win.waitForSelector('.editor');
await frame.locator('h1').first().waitFor({ timeout: 120000 });
await pause(1500);
const imported = await win.evaluate((p) => window.builder.project.importAssets([p], 'image'), PICTURE);
if (!imported?.ok || imported.assetIds?.length !== 1) throw new Error(`could not import the picture: ${JSON.stringify(imported)}`);
const picture = imported.assetIds[0];
const episodes = [
  ['1. Starting with a blank page', '2027-01-08'],
  ['2. Index cards and the long middle', '2027-01-22'],
  ['3. Margins, marginalia and a borrowed pen', '2027-02-05'],
  ['4. Keeping a commonplace book', '2027-02-19'],
  ['5. Field recordings on the night bus', '2027-03-05']
];
await apply(
  [
    { type: 'site.update', name: 'The Open Notebook', baseUrl: 'https://podcast.example' },
    {
      type: 'asset.update',
      assetId: picture,
      name: 'Two microphones',
      altSuggestion: 'Two microphones and two mugs over an open notebook'
    },
    { type: 'collection.create', collectionId: 'episodes', name: 'Episodes', kind: 'editorial' },
    ...episodes.map(([title, publishedAt], i) => ({
      type: 'entry.create',
      collectionId: 'episodes',
      entryId: `en_episode${i + 1}`,
      title,
      publishedAt,
      draft: false
    })),
    {
      type: 'entry.create',
      collectionId: 'episodes',
      entryId: 'en_episode6',
      title: '6. The notebook that outlived three apps',
      slug: '6-the-notebook-that-outlived-three-apps',
      publishedAt: '2027-03-19',
      draft: false
    },
    {
      type: 'entry.update',
      collectionId: 'episodes',
      entryId: 'en_episode6',
      excerpt: 'Ada Renner on keeping one paper notebook while everything around it changed. With part of the transcript.',
      featuredImage: picture,
      featuredImageAlt: 'Two microphones and two mugs over an open notebook',
      seoTitle: TITLE
    }
  ],
  'Add the episodes'
);

// ---- SEO → episode 6 → Link preview ----
await win.locator('.rail [data-rail="seo"]').click();
await win.locator(`${view} .seo-ov`).waitFor();
await pause(800);
await win.locator('.seo-panel .seo-open', { hasText: 'The notebook that outlived' }).first().click();
await win.locator(`${view} [data-seo-doc]`).waitFor();
await pause(1000);
await win.locator(`${view} [role="tab"]`, { hasText: 'Link preview' }).first().click();
await win.locator(`${view} .share-preview`).waitFor();
await pause(1500);

// ---- A dark wide desktop: LinkedIn, then WhatsApp, then the shorter headline on WhatsApp and back on LinkedIn ----
await setTheme('dark');
await shot('wide-start', 'dark', `${view} .share-preview`);
await pick('LinkedIn');
await shot('wide-linkedin', 'dark', card('LinkedIn'), { seen: title('LinkedIn') });
await pick('WhatsApp');
await shot('wide-whatsapp', 'dark', card('WhatsApp'), { seen: title('WhatsApp') });
await typeTitle(EDITED);
await shot('wide-whatsapp-edited', 'dark', card('WhatsApp'), { seen: title('WhatsApp') });
await pick('LinkedIn');
await shot('wide-linkedin-edited', 'dark', card('LinkedIn'), { seen: title('LinkedIn') });
await typeTitle(TITLE);
await win.keyboard.press('Tab');
await pause(800);
await pick('LinkedIn');
await shot('wide-linkedin', 'light', card('LinkedIn'), { seen: title('LinkedIn') });

// ---- A light small laptop: Slack, then Facebook, then the same edit on Slack and the way back to the previews ----
await setTheme('light');
await resize(1100, 700);
await win.evaluate(() => (document.querySelector('.seo-scroll').scrollTop = 0));
await pause(400);
await pick('Slack');
await shot('laptop-slack', 'light', card('Slack'), { seen: title('Slack') });
await shot('laptop-slack', 'dark', card('Slack'), { seen: title('Slack') });
await pick('Facebook');
await shot('laptop-facebook', 'light', card('Facebook'), { seen: title('Facebook') });
await pick('Slack');
await typeTitle(EDITED);
// The card's words stay in sight while the title is typed under the previews: docked at the top of the view.
await shot('laptop-editing', 'light', `${view} .share-dock`, { seen: `${view} .share-dock .share-card-title` });
await win.locator(`${view} .seo-to-previews`).first().click();
await pause(900);
// Said rather than refused: landing on another platform is the defect this capture exists to show.
const chosen = await win
  .locator(`${view} .share-preview [role="tab"][aria-selected="true"] .share-pick-name`)
  .first()
  .textContent()
  .catch(() => null);
console.log(
  `back to the previews: ${chosen ? `"${chosen}" chosen` : 'no platform chosen'}; Slack title in view: ${await inView(title('Slack'))}`
);
await shot('laptop-back', 'light', `${view} .share-preview`, { seen: title('Slack') });

// ---- No picture: the episode without its featured image, on a light wide desktop ----
await resize(1440, 900);
await apply([{ type: 'entry.update', collectionId: 'episodes', entryId: 'en_episode6', featuredImage: null }], 'Remove the picture');
await win.evaluate(() => (document.querySelector('.seo-scroll').scrollTop = 0));
await pause(900);
await pick('X');
await shot('wide-nopicture', 'light', card('X'), { seen: title('X') });

console.log(`wrote ${written.length} captures to ${OUT}`);
if (errors.length) console.log('page errors:', errors.slice(0, 5));
await app.close();
