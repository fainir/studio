// Design capture for Client review: preparing rounds of review pictures and coming back to earlier ones. Opt-in only,
// never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/client-review.mjs
//
// Drives the real (built) app, opened from Share as an author opens it, through a small site (the business starter)
// and a larger one (a Journal of posts, two of them drafts, with long and similar titles). Capturing is the one thing
// stood in for: the main process's review handlers are replaced (as export-dialog.mjs replaces the website export), so
// a capture holds at a known picture for its progress, and the two rounds the author makes (three pages at three
// widths, then two pages at two widths, the second with a picture that could not be taken) are kept as editions the
// editor reads through its own IPC. Writes `{state}--{theme}.png`, cropped to the dialog. Every capture checks its
// state on screen after it settles and throws rather than writing a wrong image.
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('client review capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'client-review');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];

const { WORK, cleanup } = scratch('design-client-review');
const { app, win, errors } = await launch(WORK);
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

async function dialogClip() {
  const box = await win.locator('.modal').last().boundingBox();
  const size = win.viewportSize();
  const x = Math.max(0, Math.floor(box.x - 16));
  const y = Math.max(0, Math.floor(box.y - 16));
  return {
    x,
    y,
    width: Math.min(size.width - x, Math.ceil(box.width + 32)),
    height: Math.min(size.height - y, Math.ceil(box.height + 32))
  };
}

/** Capture a state; `check` must be visible at the moment of capture, in each theme. */
async function shot(state, check, themes = BOTH) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme });
    await win.mouse.move(4, 4);
    await pause(280);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, clip: await dialogClip() });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light' });
}

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
async function apply(operations, label) {
  const r = await win.evaluate(([operations, label]) => window.builder.project.apply({ operations }, { label }), [operations, label]);
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error)}`);
  return r;
}

// ---- The main process's review handlers, replaced: editions kept in memory, a capture held at a known picture ----
await app.evaluate(({ ipcMain }) => {
  const review = { editions: [], titles: {}, hold: null, release: null, missing: null, minutesAgo: 0 };
  globalThis.__review = review;
  const stamp = (d) =>
    d
      .toISOString()
      .replace(/\.\d+Z$/, 'Z')
      .replace(/:/g, '-');
  const hex = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0');
  for (const ch of ['project:reviewEditions', 'project:captureReviewEdition', 'project:stopReviewCapture', 'project:exportReviewSheet'])
    ipcMain.removeHandler(ch);
  ipcMain.handle('project:reviewEditions', () => review.editions);
  ipcMain.handle('project:stopReviewCapture', () => {
    review.stopped = true;
    review.release?.();
    return { ok: true };
  });
  ipcMain.handle('project:exportReviewSheet', (_e, id) => {
    const m = review.editions.find((x) => x.editionId === id);
    if (!m) return { ok: false, message: 'That review edition is no longer in the project.' };
    return {
      ok: true,
      path: `${review.saveDir}/harbour-lane-studio-review-${m.editionId.slice(-8)}.html`,
      message: 'Saved the review pages as one file.'
    };
  });
  ipcMain.handle('project:captureReviewEdition', async (event, input) => {
    const send = (p) => !event.sender.isDestroyed() && event.sender.send('review:progress', { id: input.id, ...p });
    const drafts = new Set([...(input.drafts ?? []), ...(input.draftEntries ?? [])]);
    const routes = input.routes.map((route) => {
      const t = review.titles[route] ?? review.titles[`slug:${route.split('/').filter(Boolean).pop() ?? ''}`] ?? { title: route };
      return { route, title: t.title, ...(t.id && drafts.has(t.id) ? { draft: true } : {}) };
    });
    const total = routes.length * input.widths.length;
    send({ phase: 'build' });
    await new Promise((r) => setTimeout(r, 200));
    const at = review.hold ?? total;
    // The places, in capture order, of the pictures tried and not taken by `done`.
    const missedBy = (done) =>
      Array.from({ length: done }, (_, i) => i).filter(
        (i) =>
          review.missing &&
          routes[Math.floor(i / input.widths.length)].route === review.missing.route &&
          input.widths[i % input.widths.length].width === review.missing.width
      );
    for (let done = 0; done < Math.min(at, total); done++) {
      const page = routes[Math.floor(done / input.widths.length)];
      send({
        phase: 'capture',
        done,
        total,
        missed: missedBy(done),
        route: page.route,
        title: page.title,
        label: input.widths[done % input.widths.length].label
      });
    }
    if (review.hold !== null) await new Promise((r) => (review.release = r));
    review.hold = null;
    review.release = null;
    if (review.stopped) {
      review.stopped = false;
      return { ok: false, stopped: true, message: 'The capture was stopped. No edition was kept.' };
    }
    send({ phase: 'saving', done: total, total, missed: missedBy(total) });
    const made = new Date(Date.now() - review.minutesAgo * 60000);
    const editionId = `${stamp(made)}-${hex()}`;
    const captures = routes.flatMap((p) =>
      input.widths.map((w) =>
        review.missing && review.missing.route === p.route && review.missing.width === w.width
          ? {
              route: p.route,
              width: w.width,
              status: 'unavailable',
              reason: 'too-tall',
              detail: 'The page is 31,200 px tall at this width.'
            }
          : {
              route: p.route,
              width: w.width,
              status: 'captured',
              file: `${p.route}-${w.width}.png`,
              height: 2400,
              sha256: hex(),
              copy: null
            }
      )
    );
    const edition = {
      editionId,
      createdAt: made.toISOString(),
      siteName: 'Harbour Lane Studio',
      ...(input.round ? { round: input.round } : {}),
      ...(input.note ? { note: input.note } : {}),
      revision: 1,
      basePath: '',
      routes,
      widths: input.widths,
      captures,
      siteDigest: hex(),
      contentDigest: hex()
    };
    review.editions.unshift(edition);
    const missing = captures.filter((c) => c.status !== 'captured').length;
    return {
      ok: true,
      edition,
      path: `/reviews/${editionId}`,
      message: missing
        ? `Captured ${total - missing} of ${total} pictures; ${missing} could not be taken.`
        : `Captured ${total} ${total === 1 ? 'picture' : 'pictures'}.`
    };
  });
});
const saveDir = join(WORK, 'Client handoffs', '2026', 'Harbour Lane Studio', 'Review rounds');
await app.evaluate(({ shell }, dir) => {
  globalThis.__review.saveDir = dir;
  shell.showItemInFolder = () => undefined;
}, saveDir);
/** Set how the next capture behaves: held at `hold` pictures done, made `minutesAgo`, with one picture `missing`. */
const nextCapture = (o) => app.evaluate((_e, o) => Object.assign(globalThis.__review, { hold: null, missing: null, minutesAgo: 0 }, o), o);
const releaseCapture = () => app.evaluate(() => globalThis.__review.release?.());
/** Every route the site offers, by its title and its page or entry ID, so the stand-in capture names pages as the build would. */
async function learnTitles() {
  const { state } = await snapshot();
  const titles = {};
  for (const p of Object.values(state.pages)) titles[p.route] = { title: p.title, id: p.id };
  for (const c of Object.values(state.collections ?? {}))
    for (const e of Object.values(c.entries ?? {})) if (e?.slug) titles[`slug:${e.slug}`] = { title: e.title, id: e.id };
  await app.evaluate((_e, t) => Object.assign(globalThis.__review.titles, t), titles);
}

// ---- The surface: opened from Share, as the author opens it ----
const dialog = () => win.locator('.modal').last();
async function openReview() {
  await win.locator('.share-btn').click();
  await win.locator('.share-popover').getByRole('tab', { name: 'Client review' }).click();
  await win
    .locator('.share-popover')
    .getByRole('button', { name: /Choose review pages/ })
    .click();
  await dialog().locator('.client-review-rail').waitFor();
  await dialog().locator('.client-review-page-list li').first().waitFor();
  await pause(400);
}
async function closeReview() {
  await win.keyboard.press('Escape');
  await win.locator('.modal').waitFor({ state: 'detached' });
}
/** Tick exactly these pages, by title. */
async function choosePages(titles) {
  const d = dialog();
  const clear = d.locator('.client-review-pages').getByRole('button', { name: 'Clear selection', exact: true });
  if ((await clear.getAttribute('aria-disabled')) !== 'true') await clear.click();
  for (const t of titles)
    await d
      .locator('.client-review-page-list li')
      .filter({
        has: win.locator('.client-review-page-title', { hasText: new RegExp(`^(Draft)?${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
      })
      .first()
      .locator('input[type="checkbox"]')
      .check();
}
/** Turn on exactly these widths, by name. */
async function chooseWidths(labels) {
  const d = dialog();
  for (const name of ['Desktop', 'Tablet', 'Phone']) {
    const toggle = d.locator('.client-review-width').filter({ hasText: name });
    if (((await toggle.getAttribute('aria-pressed')) === 'true') !== labels.includes(name)) await toggle.click();
  }
}
async function nameRound(round, note) {
  await dialog().getByLabel('Round name (optional)').fill(round);
  await dialog().getByLabel('Note for the reviewer (optional)').fill(note);
}
const captureButton = () =>
  dialog()
    .locator('.modal-foot')
    .getByRole('button', { name: /^Capture/ });
const newRound = () => dialog().locator('.client-review-new').click();

// ---- Small site: the business starter as it comes ----
await createProject(win, { name: 'Harbour Lane Studio', parentDir: join(WORK, 'sites'), starter: 'business' });
await learnTitles();
await openReview();
await shot('small-start', '.modal .client-review-page-list li');
await closeReview();

// ---- Larger site: a Journal of posts with long, similar titles, two of them drafts, and more pages ----
{
  const posts = [
    'Rethinking the kitchen table in a narrow terrace',
    'Three decisions to make before you plan a kitchen',
    'Keeping the original floorboards',
    'Field notes from Ashford',
    'A garden room in late autumn',
    'Three questions to ask before you plan a kitchen',
    'Choosing a white that stays white',
    'A reading corner in a square metre',
    'Rethinking the hallway in a narrow terrace',
    'Light from above: rooflights in older houses',
    'What a survey tells you, and what it does not',
    'Storage under the stairs, done properly',
    'The case for a smaller kitchen island',
    'Living with lime plaster',
    'Before and after: the Kōwhai Street apartment',
    'Choosing tiles for a north-facing bathroom',
    'How we cost a renovation',
    'Colour in rooms with very little light',
    'Rethinking the kitchen table in a wide terrace',
    'Winter feature: warm rooms on a budget'
  ];
  const drafts = new Set([1, 2]);
  const slug = (t) =>
    t
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
  await apply(
    [
      { type: 'collection.create', collectionId: 'journal' },
      ...posts.map((title, i) => ({
        type: 'entry.create',
        collectionId: 'journal',
        title,
        slug: slug(title),
        publishedAt: `2026-${String(11 - Math.floor(i / 3)).padStart(2, '0')}-${String(28 - (i % 3) * 7).padStart(2, '0')}`,
        draft: drafts.has(i),
        excerpt: `${title}, from the studio journal.`
      })),
      ...['Residential interior design & renovation', 'Commercial fit-outs', 'Colour consultations'].map((title, i) => ({
        type: 'page.create',
        pageId: `pg_more${i}`,
        title,
        route: `/${slug(title).replace(/-+/g, '-')}/`
      }))
    ],
    'Start the journal'
  );
  await pause(800);
  await learnTitles();
}
const ROUND_1 = ['Home', 'Rethinking the kitchen table in a narrow terrace', 'Three decisions to make before you plan a kitchen'];
const ROUND_2 = ['Home', 'Rethinking the kitchen table in a narrow terrace'];
const NOTE_1 =
  'Does the cover crop work on a phone? Please check the first draft headline against the published story, and tell me whether the ' +
  'introduction is too long now that the pull quote has moved. The tablet view is new this round: the two-column gallery should ' +
  'drop to one column there.';

await openReview();
await choosePages(ROUND_1);
await chooseWidths(['Desktop', 'Tablet', 'Phone']);
await nameRound('Round 1, winter feature', NOTE_1);
await shot('compose-round', '.modal .client-review-table tbody tr');
// A capture held part way through: four of nine pictures taken.
await nextCapture({ hold: 4, minutesAgo: 3 });
await captureButton().click();
await dialog().locator('.client-review-progress-block').waitFor({ timeout: 30000 });
await pause(600);
await shot('capturing', '.modal .client-review-progress-block');
await releaseCapture();
await dialog().locator('.client-review-detail .client-review-outcome').waitFor({ timeout: 30000 });
await pause(400);
await shot('captured', '.modal .client-review-detail .client-review-outcome');

// ---- The second round: two pages at two widths, a name like the first's, and a picture that could not be taken ----
await newRound();
await choosePages(ROUND_2);
await chooseWidths(['Desktop', 'Phone']);
await nameRound(
  'Round 2, cover and draft',
  'The story now has a shorter introduction. Do the photos and text feel balanced in these two sizes?'
);
await nextCapture({ missing: { route: '/', width: 390 } });
await captureButton().click();
await dialog().locator('.client-review-detail .client-review-outcome').waitFor({ timeout: 30000 });
await pause(600);
await shot('second-captured', '.modal .client-review-detail .client-review-outcome');
await closeReview();

// ---- Coming back later: the dialog opened again, to send the first round once more ----
await openReview();
await dialog().locator('.client-review-rail li').last().getByRole('button').click();
await shot('revisit', '.modal .client-review-detail .client-review-table');
await dialog().locator('.modal-foot').getByRole('button', { name: 'Save as one file' }).click();
await dialog().locator('.client-review-outcome .export-path').waitFor({ timeout: 30000 });
await pause(400);
await shot('saved', '.modal .client-review-outcome .export-path', LIGHT);
await closeReview();

// ---- A short window ----
await win.setViewportSize({ width: 1024, height: 640 });
await pause(300);
await openReview();
// The stressed round at the smallest window: three pages (one a draft) at three widths, a name and the long note.
await choosePages(ROUND_1);
await chooseWidths(['Desktop', 'Tablet', 'Phone']);
await nameRound('Round 3, after the cover change', NOTE_1);
await pause(300);
await shot('small-window', '.modal .client-review-table tbody tr');
// Every published page at once: the table scrolls under its headings, and the name and note stay in view.
await dialog().locator('.client-review-pages').getByRole('button', { name: 'Add all published', exact: true }).click();
await pause(300);
await shot('small-window-all', '.modal .client-review-table tbody tr', LIGHT);
await closeReview();

await app.close();
cleanup();

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`client review capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
