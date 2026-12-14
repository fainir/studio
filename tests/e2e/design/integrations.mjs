// Design capture for Site settings › Integrations and code's Integrations section: the catalogue of services, the ones
// added, one open setup and the consent switch over them all. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/integrations.mjs
//
// Drives the real (built) app with a populated business project and adds services through the same project:apply
// channel the editor uses. Writes `{state}--{theme}.png`, the whole window, at a laptop size (1280 × 800, `laptop-*`) and
// a wide one (1600 × 960, `wide-*`), in light and dark: with no service added, with one, and with three (Plausible
// Analytics, Microsoft Clarity and Google Ads, visitors asked for consent); the three scrolled down to where the
// catalogue starts; one of the three open; the No cookies filter; Advertising alone; one service being added; Google Ads
// without a conversion label; and Google Ads open with its conversion label focused. With the three added, every
// summary must be whole on the laptop screen without scrolling or opening anything. Every capture is checked on screen
// after it settles, and a state that did not render throws instead of writing a wrong image.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, launch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('integrations capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'integrations');
mkdirSync(OUT, { recursive: true });
// Resolved, because Vite fails to import through a symlinked project path (macOS tmpdir is one).
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-design-integrations-')));
const LAPTOP = { width: 1280, height: 800 };
const WIDE = { width: 1600, height: 960 };
const { app, win } = await launch(WORK, {}, { viewport: LAPTOP });
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
const pause = (ms) => win.waitForTimeout(ms);
const written = [];

await win.waitForSelector('.welcome');
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

const view = '.site-settings-view';
const section = `${view} [data-section="site-integrations"]`;
const scroller = `${view} .ssv-scroll`;
const row = (id) => `${section} [data-integration="${id}"]`;

/** Capture `state` per theme, the whole window. `check` must be visible at the moment of capture. */
async function shot(state, check, { themes = ['light', 'dark'], before } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme });
    await pause(300);
    if (before) await before();
    await win.mouse.move(2, 700);
    await pause(250);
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
  await win.emulateMedia({ colorScheme: 'light' });
}

const mustApply = async (operations, label) => {
  const r = await win.evaluate(([ops, l]) => window.builder.project.apply({ operations: ops }, { label: l }), [operations, label]);
  if (!r?.ok) throw new Error(`could not apply "${label}": ${JSON.stringify(r?.error)}`);
  await pause(900);
};
/** Scroll the group so `sel` sits `offset` pixels below the scroller's top edge; `top` scrolls to the start. */
const scrollToEl = (sel, offset = 24) =>
  win.evaluate(
    ([s, scr, o]) => {
      const box = document.querySelector(scr);
      if (s === 'top') return void (box.scrollTop = 0);
      const el = document.querySelector(s);
      if (!el) throw new Error(`nothing matches ${s}`);
      box.scrollTop = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - o;
    },
    [sel, scroller, offset]
  );
/** Every one of these added services' summaries is whole on screen, without scrolling or opening anything. */
const inView = async (ids) => {
  const height = (await win.viewportSize()).height;
  for (const id of ids) {
    const box = await win.locator(`${row(id)} .site-integration-head`).boundingBox();
    if (!box || box.y < 0 || box.y + box.height > height)
      throw new Error(`${id}'s summary is not whole on screen (${JSON.stringify(box)})`);
  }
};
const blur = () => win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
const size = async (s) => {
  await win.setViewportSize(s);
  await pause(600);
};
/** The search and the category filter, as the author sets them. */
const narrow = async ({ query = '', filter = 'All' } = {}) => {
  await win.locator('#site-integration-search').fill(query);
  await win.locator(section).getByRole('radio', { name: filter, exact: true }).click();
  await blur();
  await pause(300);
};
/** An added service's settings, open: its own disclosure when it has one, otherwise they are always showing. */
const openService = async (id) => {
  const toggle = win.locator(`${row(id)} [data-integration-open]`);
  if ((await toggle.count()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await pause(300);
};
const closeServices = async () => {
  for (const t of await win.locator(`${section} [data-integration-open][aria-expanded="true"]`).all()) await t.click();
  await pause(200);
};

// ---- A populated business site, Integrations and code open ----
await createProject(win, { name: 'Lark & Light Studio', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
await pause(1500);
await win.locator('[data-rail="site"]').first().click();
await win.locator(view).waitFor();
await win.locator('.ssg-row[data-group="code"]').click();
await win.locator(section).waitFor();
for (let i = 0; i < 6; i++) {
  const closed = win.locator(`${section} .section-head[aria-expanded="false"]`);
  if (!(await closed.count())) break;
  await closed.first().click();
  await pause(250);
}
await blur();
await pause(500);

// ---- No service added: the catalogue as a first visit finds it ----
await shot('laptop-zero', `${row('cloudflare')}`);
await size(WIDE);
await shot('wide-zero', `${row('cloudflare')}`);
await size(LAPTOP);

// Finding a cookieless option: the No cookies filter.
await narrow({ filter: 'No cookies' });
await shot('laptop-no-cookies', `${row('plausible')}`);
await narrow();

// One open setup from the catalogue: Umami being added, from the top of the page as a designer clicks it, nothing
// positioned by the harness: the form's own actions must show.
await scrollToEl('top');
await win.locator(`${row('umami')} .site-integration-toggle`).click();
await win.locator('#integration-umami-new-websiteId').waitFor();
await pause(300);
await shot('laptop-adding', '#integration-umami-new-websiteId', {
  before: async () => {
    const { top, bottom } = await win
      .locator(`${row('umami')} .site-integration-actions`)
      .last()
      .boundingBox()
      .then((b) => ({ top: b.y, bottom: b.y + b.height }));
    const height = await win.evaluate(() => window.innerHeight);
    if (top < 0 || bottom > height) throw new Error(`Umami's Add actions are out of view (${top}–${bottom} of ${height})`);
  }
});
await win.locator('#integration-umami-new-websiteId').press('Escape');
await pause(300);
await blur();

// ---- One service added ----
await mustApply([{ type: 'site.update', integrations: { plausible: { site: 'lark-light.example' } } }], 'Design capture: one integration');
await scrollToEl('top');
await shot('laptop-one', row('plausible'));

// ---- Three added, visitors asked for consent ----
await mustApply(
  [
    {
      type: 'site.update',
      privacyConsent: true,
      integrations: {
        clarity: { projectId: 'sample2026' },
        googleAds: { conversionId: 'AW-123456789', label: 'SampleQuote' }
      }
    }
  ],
  'Design capture: three integrations'
);
await closeServices();
await scrollToEl('top');
await shot('laptop-three', row('googleAds'), { before: () => inView(['plausible', 'clarity', 'googleAds']) });
// One open setup among the three: Plausible's settings.
await openService('plausible');
await shot('laptop-three-open', row('plausible'));
await closeServices();
// Down to where the added ones end and the catalogue starts.
await scrollToEl(row('googleAds'), 160);
await shot('laptop-three-boundary', row('cloudflare'));
await size(WIDE);
await scrollToEl('top');
await shot('wide-three', row('googleAds'));
await scrollToEl(row('googleAds'), 200);
await shot('wide-three-boundary', row('cloudflare'));
await size(LAPTOP);

// Advertising alone, with the three added.
await scrollToEl('top');
await narrow({ filter: 'Advertising' });
await shot('laptop-advertising', row('googleAds'));
// Its settings open under the filter.
await openService('googleAds');
await shot('laptop-advertising-open', '#integration-googleAds-label', { themes: ['light'] });
await closeServices();
await narrow();

// Google Ads with no conversion label: the tag alone, recording no conversion.
await mustApply([{ type: 'site.update', integrations: { googleAds: { label: '' } } }], 'Design capture: no conversion label');
await scrollToEl('top');
await shot('laptop-ads-no-label', row('googleAds'), { themes: ['light'] });
await mustApply([{ type: 'site.update', integrations: { googleAds: { label: 'SampleQuote' } } }], 'Design capture: conversion label');

// Changing just the conversion label, as a designer does it: from the top, Settings on Google Ads, nothing positioned
// by the harness, so the capture shows where opening it leaves the label.
await scrollToEl('top');
await openService('googleAds');
await shot('laptop-ads-open', '#integration-googleAds-label');
await shot('laptop-ads-label', '#integration-googleAds-label:focus', {
  before: async () => {
    await win.locator('#integration-googleAds-label').focus();
  }
});
await blur();

await app.close();
const files = readdirSync(OUT).filter((f) => f.endsWith('.png'));
const missing = written.filter((p) => !files.includes(p.split('/').pop()));
if (errors.length) console.error('page errors:', errors);
if (missing.length) throw new Error(`missing files: ${missing.join(', ')}`);
console.log(`integrations capture: wrote ${written.length} images to ${OUT}`);
rmSync(WORK, { recursive: true, force: true });
