// Design capture for Visitor text (Site settings > Visitor text and not-found page): the long, searchable list of the
// words a site says on its own, read the way a full copy pass reads it. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/visitor-text.mjs
//
// Drives the real (built) app with a populated business project, seeds five wordings of the author's own (one of them
// leaving out a fill-in it needs) and a German set with long and short wordings through the same project:apply channel
// the editor uses, and writes `{state}--{theme}.png`: the Site settings view alone, at 2x. The states are the top of the
// list, the middle of a long group, the Posts group with edits among built-in wording, a search, the Changed view (wide
// and narrow), German, a wording being typed with a fill-in left out, a search that finds nothing, and the Not-found
// page card that shares the wording row. Every capture is checked on screen after it settles, and a state that did not
// render throws instead of writing a wrong image.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('visitor text capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'visitor-text');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-design-visitor-text-')));
const { app, win } = await launch(WORK);
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

// Captures at 2x, so 12px notes and code fill-ins are legible to a reviewer.
const cdp = await win.context().newCDPSession(win);
const size = async (width, height) => {
  await win.setViewportSize({ width, height });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await pause(400);
};
await size(1440, 900);

await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

const view = '.site-settings-view';
const group = `${view} .ssv-group[data-ssv-group="text"]:not([hidden])`;
const scroller = `${view} .ssv-scroll`;
const results = `${group} .vt-results`;
const row = (key) => `${group} [data-vt-key="${key}"]`;

/** Capture `state` per theme: the Site settings view alone. `check` must be visible at the moment of capture. */
async function shot(state, check, { themes = ['light', 'dark'], before } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme });
    await pause(250);
    if (before) await before();
    // The pointer off the view, so no row or card heading shows its hover.
    await win.mouse.move(2, 600);
    await pause(200);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    // Through CDP so the 2x device scale holds (Playwright's own screenshot renders at 1x here).
    const b = await win.locator(view).boundingBox();
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: b.x, y: b.y, width: b.width, height: b.height, scale: 1 }
    });
    writeFileSync(path, Buffer.from(data, 'base64'));
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light' });
}

const apply = (operations, label) =>
  win.evaluate(([ops, l]) => window.builder.project.apply({ operations: ops }, { label: l }), [operations, label]);
const mustApply = async (operations, label) => {
  const r = await apply(operations, label);
  if (!r?.ok) throw new Error(`could not apply "${label}": ${JSON.stringify(r?.error)}`);
  await pause(900);
};
/** Scroll the view so `sel` sits `offset` pixels below the scroller's top edge. */
const scrollToEl = (sel, offset = 24) =>
  win.evaluate(
    ([s, scr, o]) => {
      const el = document.querySelector(s);
      if (!el) throw new Error(`nothing matches ${s}`);
      const box = document.querySelector(scr);
      box.scrollTop = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - o;
    },
    [sel, scroller, offset]
  );
const blur = () => win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
const find = win.locator(`${group} .vt-find input[type="search"]`);
const search = async (q) => {
  await find.fill(q);
  await pause(300);
  await blur();
};
const showOnly = async (label) => {
  await win.locator(`${group} .vt-find [role="radio"]`, { hasText: new RegExp(`^${label}`) }).click();
  await pause(300);
  await blur();
};
const rowsShown = () => win.locator(`${results} [data-vt-key]`).count();

// ---- A populated business site, with a proofreading pass under way: two navigation labels (one leaving out the
// {link} it needs) and three of the Posts wordings of the author's own, and a German set, long and short ----
await createProject(win, { name: 'Harbour Lane Studio', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
await pause(1500);
await mustApply(
  [
    {
      type: 'site.update',
      visitorText: {
        language: 'en',
        text: {
          menu: 'Open site menu',
          submenu: 'Open subpages',
          readingTime: '{count} mins',
          entryPrevious: 'Previously in the journal',
          entryNext: 'Read next: {title}',
          notFoundHeading: 'We can’t find that page'
        }
      }
    },
    {
      type: 'site.update',
      visitorText: {
        language: 'de',
        text: {
          skipLink: 'Direkt zum Hauptinhalt springen und die Navigation überspringen',
          menu: 'Menü',
          mainNav: 'Hauptnavigation der Website mit allen Bereichen',
          submenu: 'Unterseiten von {link} anzeigen',
          searchLink: 'Suche',
          breadcrumb: 'Pfadnavigation zurück zur Startseite'
        }
      }
    }
  ],
  'Design capture: visitor text'
);

await win.locator('[data-rail="site"]').first().click();
await win.locator(view).waitFor();
await win.locator(`.ssg-row[data-group="text"]`).click();
await win.locator(group).waitFor();
const head = win.locator(`${group} .section-head`, { hasText: /^Visitor text/ }).first();
if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
await win.locator(results).waitFor();
await blur();
await pause(600);
const total = await rowsShown();
if (total < 200) throw new Error(`Visitor text shows ${total} wordings; expected the full list`);

// ---- The full list: its top, the Posts group with edits among built-in wording, and the middle of a long group with
// no heading in sight (looking away and back) ----
await shot('full-top', results, { before: () => scrollToEl(`${group} .section`, 16) });
await shot('full-posts', row('readingTime'), { before: () => scrollToEl(`${group} [role="group"]:has([data-vt-key="readingTime"])`, 120) });
await shot('full-mid', row('formCheck'), { before: () => scrollToEl(row('formTypeEmail'), 40) });

// ---- Search: everything about posts ----
await search('post');
const filtered = await rowsShown();
if (filtered < 3 || filtered >= total) throw new Error(`searching "post" shows ${filtered} of ${total}`);
await shot('filter-post', row('readingTime'), { before: () => scrollToEl(`${group} .vt-find`, 16) });

// ---- Changed: the five edits, the warning among them, wide then narrow ----
await search('');
await showOnly('Changed');
const changed = await rowsShown();
if (changed !== 5) throw new Error(`Changed shows ${changed} wordings; expected 5`);
await shot('changed', row('submenu'), { before: () => scrollToEl(`${group} .vt-find`, 16) });
await size(1180, 760);
await shot('changed-narrow', row('submenu'), { themes: ['light'], before: () => scrollToEl(`${group} .vt-find`, 16) });
await size(1440, 900);
await showOnly('All');

// ---- German: long and short wordings of the author's own beside built-in English ----
await win.locator(`${group} select.select`).first().selectOption({ value: 'de' });
await pause(500);
await blur();
await shot('german', row('skipLink'), { themes: ['light'], before: () => scrollToEl(`${group} .section`, 16) });
await win.locator(`${group} select.select`).first().selectOption({ index: 0 });
await pause(500);

// ---- Typing: Reading time reworded without its {count}, focus still in the field ----
await scrollToEl(row('readingTime'), 160);
const reading = win.locator(`${row('readingTime')} textarea, ${row('readingTime')} input`).first();
await reading.focus();
await reading.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+a`);
await reading.pressSequentially('A short read');
await pause(300);
await shot('typing', `${row('readingTime')} .field-warning`, { themes: ['light'] });
await reading.press('Escape');
await blur();
await pause(300);

// ---- A search that finds nothing ----
await search('zzzz');
await shot('no-match', `${group} .vt-empty`, { themes: ['light'], before: () => scrollToEl(`${group} .vt-find`, 16) });
await search('');

// ---- The Not-found page card below, which shares the wording row: one wording of the author's own ----
const nf = `${group} [data-section="site-not-found"]`;
const nfHead = win.locator(`${nf} .section-head`).first();
if ((await nfHead.getAttribute('aria-expanded')) !== 'true') await nfHead.click();
await pause(400);
await shot('notfound', `${nf} [data-vt-key="notFoundHeading"]`, { themes: ['light'], before: () => scrollToEl(nf, 16) });

await app.close();
rmSync(WORK, { recursive: true, force: true });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`visitor text capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
