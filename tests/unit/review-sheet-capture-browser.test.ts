/**
 * Design captures of the offline review sheet (#1134, #5826): the one HTML file a client opens from their Downloads.
 * Opt-in: it runs only with DESIGN_CAPTURE_DIR set, and writes one PNG per state, device and theme there
 * (`<edition>--<state>--<device>--<theme>.png`). It never runs in CI.
 *
 *   DESIGN_CAPTURE_DIR=/abs/dir npx vitest run --project browser tests/unit/review-sheet-capture-browser.test.ts
 *   DESIGN_CAPTURE_ONLY=round,simple narrows it to some editions.
 *
 * Everything on the way is the real thing: a small interiors studio website is served as the review server serves a
 * build, each page is pictured by the app's own steps (review-shot) through a DevTools session, the edition is written
 * and opened as the app writes and opens one, and the sheet is written to a folder of its own and opened from disk
 * with no network, as a client opens it. Two editions: a named round of three pages at three widths with a note for
 * reviewers, and a single page at the default widths with neither.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StaticPreviews } from '../../src/main/static-preview';
import { shootReviewPage, type CdpPage } from '../../src/main/review-shot';
import { openReviewEdition, writeReviewEdition } from '../../src/main/review-edition';
import { reviewSheet, writeReviewSheet } from '../../src/main/review-sheet';
import type { ReviewPage, ReviewRoundWords, ReviewWidth } from '../../src/shared/review-edition';

const OUT = process.env.DESIGN_CAPTURE_DIR ?? '';
const ONLY = (process.env.DESIGN_CAPTURE_ONLY ?? '').split(',').filter(Boolean);
const browserInstalled = existsSync(chromium.executablePath());
const FONT = 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2';
const PHOTOS = 'tests/fixtures/sample-photos';

const DEVICES = {
  laptop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
} as const;
const THEMES = ['light', 'dark'] as const;

// The website the client is shown: its own type, colours and photographs, which the sheet must leave as they are.
const SITE_CSS = `
@font-face{font-family:"Studio Sans";src:url(/studio/inter.woff2) format("woff2");font-weight:100 900}
*{box-sizing:border-box}html,body{margin:0}
body{font:16px/1.6 "Studio Sans",sans-serif;color:#1f2a30;background:#f7f8f9}
.wrap{max-width:1140px;margin:0 auto;padding:0 32px}
header{border-bottom:1px solid #e3e6e8;background:#f7f8f9}
header .wrap{display:flex;align-items:center;justify-content:space-between;height:76px}
.brand{font:400 23px/1 Georgia,"Times New Roman",serif;letter-spacing:-.01em}
nav ul{display:flex;gap:6px;list-style:none;margin:0;padding:0;align-items:center}
nav a{color:#4b565c;text-decoration:none;font-size:14px;padding:8px 12px;border-radius:6px}
nav a.on{background:#e6e9eb;color:#1f2a30;font-weight:600}
nav a.cta{background:#24496e;color:#fff;border-radius:999px;padding:9px 18px;font-weight:600;margin-left:12px}
.menu{display:none;font-size:22px}
.hero{display:grid;grid-template-columns:1fr 1.1fr;gap:56px;align-items:center;padding-top:88px;padding-bottom:88px}
.eyebrow{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#3a6488;font-weight:600;margin:0 0 12px}
h1{font:400 54px/1.08 Georgia,serif;margin:0 0 20px;letter-spacing:-.015em}
h2{font:400 36px/1.15 Georgia,serif;margin:0 0 16px}
h3{font:400 22px/1.25 Georgia,serif;margin:14px 0 6px}
.lead{font-size:18px;color:#5b666c;margin:0 0 28px;max-width:34em}
.btns{display:flex;gap:12px;flex-wrap:wrap}
.btn{display:inline-block;padding:12px 22px;border-radius:999px;font-weight:600;font-size:15px;text-decoration:none}
.btn.primary{background:#24496e;color:#fff}.btn.ghost{border:1px solid #8b959a;color:#1f2a30}
.hero img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:16px;box-shadow:0 18px 40px rgba(31,42,48,.14)}
section.band{padding:72px 0;border-top:1px solid #e3e6e8}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:28px}
.grid img{width:100%;aspect-ratio:4/5;object-fit:cover;border-radius:12px}
.grid p{color:#5b666c;margin:0}
.steps{display:grid;grid-template-columns:repeat(2,1fr);gap:28px 48px;counter-reset:s}
.steps div{border-top:2px solid #24496e;padding-top:16px}
.dark{background:#1a2a36;color:#eef2f4}.dark .lead{color:#b8c6cf}.dark .btn.primary{background:#eef2f4;color:#1a2a36}
.quote{font:italic 400 28px/1.4 Georgia,serif;max-width:30em;margin:0 0 16px}
footer{padding:56px 0;color:#5b666c;font-size:14px;background:#eef0f1}
footer .wrap{display:grid;grid-template-columns:2fr 1fr 1fr;gap:32px}
footer h4{color:#1f2a30;margin:0 0 8px;font-size:14px}
footer ul{list-style:none;margin:0;padding:0}
@media (max-width:900px){
  .hero{grid-template-columns:1fr;gap:40px;padding-top:64px;padding-bottom:64px}
  h1{font-size:46px}
  .grid{grid-template-columns:repeat(2,1fr)}
}
@media (max-width:560px){
  .wrap{padding:0 22px}
  header .wrap{height:64px}.brand{font-size:21px}
  nav{display:none}.menu{display:block}
  .hero{padding-top:48px;padding-bottom:48px;gap:32px}
  h1{font-size:36px}h2{font-size:28px}
  .btns{flex-direction:column}.btn{text-align:center}
  .grid,.steps{grid-template-columns:1fr}
  footer .wrap{grid-template-columns:1fr}
}`;

const NAV = ['Home', 'Work', 'Process', 'About', 'Contact'];
const head = (on: string) =>
  `<header><div class="wrap"><span class="brand">Signal Hill Design Office</span><nav><ul>${NAV.map(
    (n) => `<li><a href="#" class="${n === on ? 'on' : ''}">${n}</a></li>`
  ).join('')}<li><a href="#" class="cta">Start a project</a></li></ul></nav><span class="menu" aria-hidden="true">☰</span></div></header>`;
const foot = `<footer><div class="wrap"><div><strong>Signal Hill Design Office</strong><p>Interior design, space planning and furnishing for homes and small workplaces.</p><p>© 2026 Signal Hill Design Office.</p></div><div><h4>Explore</h4><ul>${NAV.map((n) => `<li>${n}</li>`).join('')}</ul></div><div><h4>Contact</h4><ul><li>hello@example.com</li><li>+1 555 0134</li><li>12 Harbor Lane, Millbrook</li></ul></div></div></footer>`;
const doc = (title: string, on: string, main: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} – Signal Hill Design Office</title><link rel="stylesheet" href="/studio/site.css"></head><body>${head(on)}<main>${main}</main>${foot}</body></html>`;

const SITE: Record<string, string> = {
  'index.html': doc(
    'Home',
    'Home',
    `<div class="wrap hero"><div><p class="eyebrow">Interior design studio</p><h1>Rooms with a view of the mountain</h1><p class="lead">We plan, design and furnish homes and small workplaces, from the first measured drawing to the last cushion.</p><div class="btns"><a class="btn primary" href="#">Book a consultation</a><a class="btn ghost" href="#">See recent projects</a></div></div><img src="/studio/hero.jpg" alt="A calm living room with dried flowers by a tall window"></div>
<section class="band"><div class="wrap"><p class="eyebrow">Selected rooms</p><h2>Four rooms, one quiet palette</h2><div class="grid">
<div><img src="/studio/dining.jpg" alt=""><h3>The long table</h3><p>A dining room built around a table for twelve, lit low for late suppers.</p></div>
<div><img src="/studio/reading.jpg" alt=""><h3>A reading corner</h3><p>One chair, one lamp and a shelf at arm’s length.</p></div>
<div><img src="/studio/bedroom.jpg" alt=""><h3>North bedroom</h3><p>Linen, oak and a window that frames the ridge at dawn.</p></div>
</div></div></section>
<section class="band dark"><div class="wrap"><p class="quote">“They listened for a whole afternoon before they drew a single line. The house finally feels like ours.”</p><p class="lead">Mara and Tom, Millbrook</p></div></section>
<section class="band"><div class="wrap"><p class="eyebrow">Consultations</p><h2>Bring us the room that isn’t working</h2><p class="lead">A two-hour visit, a written summary and honest budget guidance, for a fixed $350. We reply within two working days.</p><div class="btns"><a class="btn primary" href="#">Book a consultation</a></div></div></section>`
  ),
  'work/index.html': doc(
    'Work',
    'Work',
    `<div class="wrap" style="padding:72px 32px 24px"><p class="eyebrow">Recent work</p><h1>Projects from the last two years</h1><p class="lead">Homes, a bakery and a small architecture office, each finished within its budget.</p></div>
<section class="band"><div class="wrap grid">
<div><img src="/studio/kitchen.jpg" alt=""><h3>Harbor Lane kitchen</h3><p>Open shelving, a stone counter and room for two cooks.</p></div>
<div><img src="/studio/studio.jpg" alt=""><h3>Millbrook studio</h3><p>A shared office for six, with a quiet room for calls.</p></div>
<div><img src="/studio/dining.jpg" alt=""><h3>Ridge house dining</h3><p>The long table, and the light above it.</p></div>
<div><img src="/studio/bedroom.jpg" alt=""><h3>North bedroom</h3><p>Linen, oak and an unbroken view.</p></div>
<div><img src="/studio/reading.jpg" alt=""><h3>Reading corner</h3><p>A chair that was worth the wait.</p></div>
<div><img src="/studio/hero.jpg" alt=""><h3>Garden room</h3><p>Warm through winter, open all summer.</p></div>
</div></section>`
  ),
  'process/index.html': doc(
    'Process',
    'Process',
    `<div class="wrap" style="padding:72px 32px 24px"><p class="eyebrow">How we work</p><h1>Four steps, no surprises</h1><p class="lead">Every project follows the same path, so you always know what comes next and what it costs.</p></div>
<section class="band"><div class="wrap steps">
<div><h3>1. Listen</h3><p>A visit to see how you live in the room now, and what you would change.</p></div>
<div><h3>2. Draw</h3><p>Measured plans, elevations and a schedule of finishes, revised with you until they are right.</p></div>
<div><h3>3. Source</h3><p>Furniture, lighting and textiles ordered and tracked, with every price agreed first.</p></div>
<div><h3>4. Finish</h3><p>We install, style and photograph the room, then hand it back to you.</p></div>
</div></section>`
  )
};

const ROUND: { words: ReviewRoundWords; pages: ReviewPage[]; widths: ReviewWidth[] } = {
  words: {
    round: 'Round 2: Photographs and typography',
    note: 'Please check the new heading and the order of the four rooms.\nWhich image should open the gallery?'
  },
  pages: [
    { route: '/', title: 'Home' },
    { route: '/work/', title: 'Work' },
    { route: '/process/', title: 'Process' }
  ],
  widths: [
    { label: 'Desktop', width: 1440 },
    { label: 'Tablet', width: 834 },
    { label: 'Phone', width: 390 }
  ]
};
const SIMPLE = {
  words: {},
  pages: [{ route: '/', title: 'Home' }],
  widths: [
    { label: 'Desktop', width: 1440 },
    { label: 'Phone', width: 390 }
  ]
};

let root = '';
let server = '';
let browser: Browser;
const previews = new StaticPreviews();

beforeAll(async () => {
  if (!OUT || !browserInstalled) return;
  root = mkdtempSync(join(tmpdir(), 'so-sheet-capture-'));
  const site = join(root, 'site');
  mkdirSync(join(site, 'studio'), { recursive: true });
  for (const [file, html] of Object.entries(SITE)) {
    mkdirSync(join(site, file, '..'), { recursive: true });
    writeFileSync(join(site, file), html);
  }
  writeFileSync(join(site, 'studio', 'site.css'), SITE_CSS);
  copyFileSync(FONT, join(site, 'studio', 'inter.woff2'));
  for (const f of readdirSync(PHOTOS)) copyFileSync(join(PHOTOS, f), join(site, 'studio', f));
  server = await previews.serve(site);
  browser = await chromium.launch();
  mkdirSync(OUT, { recursive: true });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  previews.stopAll();
  if (root) rmSync(root, { recursive: true, force: true });
});

/** Picture one page at one width with the app's own steps, in a fresh page as the app's hidden window is. */
async function shoot(url: string, width: number) {
  const context = await browser.newContext({ viewport: null });
  try {
    const p = await context.newPage();
    const s: CDPSession = await context.newCDPSession(p);
    const listeners = new Set<(method: string, params: Record<string, unknown>) => void>();
    for (const name of [
      'Network.requestWillBeSent',
      'Network.responseReceived',
      'Network.loadingFinished',
      'Network.loadingFailed',
      'Page.loadEventFired'
    ] as const)
      s.on(name, (params: unknown) => listeners.forEach((l) => l(name, params as Record<string, unknown>)));
    const cdp: CdpPage = {
      send: (method, params) => s.send(method as 'Page.enable', params as never),
      listen: (l) => (listeners.add(l), () => void listeners.delete(l))
    };
    return await shootReviewPage(cdp, url, width);
  } finally {
    await context.close();
  }
}

/** The sheet of an edition of `pages` at `widths`, written as the app writes it, in a folder of its own. */
async function sheet(name: string, e: typeof ROUND | typeof SIMPLE): Promise<string> {
  const project = join(root, `project-${name}`);
  mkdirSync(project);
  const { manifest } = await writeReviewEdition({
    projectDir: project,
    site: join(root, 'site'),
    server,
    siteName: 'Signal Hill Design Office',
    words: e.words,
    basePath: '',
    revision: 14,
    pages: e.pages,
    widths: e.widths,
    shoot,
    work: mkdtempSync(join(root, 'work-')),
    now: () => new Date('2026-12-14T01:51:31Z')
  });
  const missing = manifest.captures.filter((c) => c.status !== 'captured');
  if (missing.length) throw new Error(`Pictures not taken: ${JSON.stringify(missing)}`);
  const opened = await openReviewEdition(project, manifest.editionId);
  if (!opened.ok) throw new Error(opened.message);
  const downloads = join(root, `downloads-${name}`);
  mkdirSync(downloads);
  const file = join(downloads, 'review.html');
  const done = await writeReviewSheet(file, reviewSheet(opened.manifest, opened.picture, opened.copy), {
    fresh: true,
    stillOpen: () => true
  });
  if (done !== 'written') throw new Error(`The sheet was not written: ${done}`);
  return file;
}

/** Every picture on the sheet decoded, or a throw: a capture of broken images is never written. */
async function settled(page: Page) {
  const broken = await page.evaluate(
    `Promise.all([...document.images].map((i) => i.decode().then(() => i.naturalWidth > 0, () => false))).then((ok) => ok.filter((x) => !x).length)`
  );
  if (broken) throw new Error(`${broken} pictures did not decode`);
  await page.evaluate('document.fonts.ready');
}

/** Scroll so that the element `find` returns sits `offset` pixels below the top of the window. */
async function scrollTo(page: Page, find: string, offset: number) {
  const ok = await page.evaluate(
    `(() => { const el = (${find})(); if (!el) return false; const top = el.getBoundingClientRect().top + scrollY; scrollTo(0, Math.max(0, top - ${offset})); return true; })()`
  );
  if (!ok) throw new Error(`Nothing to scroll to: ${find}`);
  await page.waitForTimeout(50);
}

interface Shot {
  state: string;
  devices: Array<keyof typeof DEVICES>;
  themes: ReadonlyArray<(typeof THEMES)[number]>;
  /** Put the window where the picture is taken; full-page when `full`. */
  at?: (page: Page) => Promise<void>;
  full?: boolean;
}

/** The picture of the Tablet width's figure on the sheet, located by what it shows, not by the sheet's markup. */
const TABLET = `() => { const i = [...document.images].find((i) => /Tablet/.test(i.alt)); return i && (i.closest('figure') || i.parentElement); }`;
/** The first page's Phone picture, the tallest; scrolled into its middle to show a caption held at the top. */
const PHONE = `() => [...document.images].find((i) => /Phone/.test(i.alt))`;
const FIRST_COPY = `() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((h) => /Rooms with a view of the mountain/.test(h.textContent))`;

const EDITIONS: Record<string, { e: typeof ROUND | typeof SIMPLE; shots: Shot[] }> = {
  round: {
    e: ROUND,
    shots: [
      { state: 'cover', devices: ['laptop', 'phone'], themes: THEMES },
      { state: 'pair', devices: ['laptop'], themes: THEMES, at: (p) => scrollTo(p, TABLET, 60) },
      { state: 'pair', devices: ['phone'], themes: ['light'], at: (p) => scrollTo(p, TABLET, 40) },
      { state: 'text', devices: ['laptop', 'phone'], themes: ['light'], at: (p) => scrollTo(p, FIRST_COPY, 160) },
      { state: 'scrolling', devices: ['laptop'], themes: ['dark'], at: (p) => scrollTo(p, PHONE, -700) },
      { state: 'scrolling', devices: ['phone'], themes: ['light'], at: (p) => scrollTo(p, PHONE, -900) },
      {
        state: 'end',
        devices: ['laptop', 'phone'],
        themes: THEMES,
        at: async (p) => {
          await p.evaluate('scrollTo(0, document.documentElement.scrollHeight)');
          await p.waitForTimeout(50);
        }
      },
      { state: 'full', devices: ['laptop'], themes: ['light'], full: true }
    ]
  },
  simple: {
    e: SIMPLE,
    shots: [
      { state: 'cover', devices: ['laptop', 'phone'], themes: THEMES },
      { state: 'full', devices: ['laptop', 'phone'], themes: ['light'], full: true }
    ]
  }
};

describe.runIf(!!OUT && browserInstalled)('offline review sheet captures', () => {
  for (const [name, { e, shots }] of Object.entries(EDITIONS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    it(`captures the ${name} edition`, async () => {
      const file = await sheet(name, e);
      const metrics: Record<string, { firstPicture: number }> = {};
      let written = 0;
      for (const shot of shots)
        for (const device of shot.devices)
          for (const theme of shot.themes) {
            const context = await browser.newContext({ ...DEVICES[device], colorScheme: theme, offline: true });
            try {
              const page = await context.newPage();
              const requests: string[] = [];
              page.on('request', (r) => requests.push(r.url()));
              await page.goto(pathToFileURL(file).href);
              await settled(page);
              await shot.at?.(page);
              // Where the first picture starts on the first screen (#5826 measured it at y=685 on a phone).
              if (shot.state === 'cover')
                metrics[`${name}--cover--${device}--${theme}`] = {
                  firstPicture: Math.round(Number(await page.evaluate('document.images[0].getBoundingClientRect().top')))
                };
              const png = await page.screenshot({ fullPage: !!shot.full, animations: 'disabled' });
              const out = join(OUT, `${name}--${shot.state}--${device}--${theme}.png`);
              // A full page is long: kept at a width a reviewer can take in whole.
              if (shot.full)
                await sharp(png)
                  .resize({ width: device === 'phone' ? 390 : 720 })
                  .png()
                  .toFile(out);
              else writeFileSync(out, png);
              expect(requests).toEqual([pathToFileURL(file).href]);
              written++;
            } finally {
              await context.close();
            }
          }
      writeFileSync(join(OUT, `${name}--metrics.json`), `${JSON.stringify(metrics, null, 2)}\n`);
      const expected = shots.reduce((n, s) => n + s.devices.length * s.themes.length, 0);
      expect(written).toBe(expected);
      expect(readdirSync(OUT).filter((f) => f.startsWith(`${name}--`) && f.endsWith('.png')).length).toBeGreaterThanOrEqual(expected);
    }, 300_000);
  }
});
