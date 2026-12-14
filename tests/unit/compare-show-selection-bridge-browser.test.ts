/**
 * Compare sizes' Show selection (#5874), on the real preview bridge in a real browser frame. A size beside the canvas is
 * a measuring frame showing its page as visitors see it (Preview), yet asked to show the canvas's selection it does as
 * the canvas does in Edit: the copy this width shows, clear of the site's header that stays at the top, waited for when
 * it is not on the page yet (an update still arriving). The canvas's own page in Preview waits for nothing, as before.
 */
import { existsSync } from 'node:fs';
import { chromium, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bridge } from './bridge-script';

const browserInstalled = existsSync(chromium.executablePath());

/** A long page under a sticky header, with a copy of the section this width hides above the one it shows. */
const FRAME = `<!doctype html><html><head><style>
html{overflow-anchor:none}body{margin:0}header{position:sticky;top:0;height:80px;background:#222;z-index:1}
.gap{height:1800px}.approach{height:160px;background:#ccc}.hidden{display:none}
</style></head><body><header>Site</header>
<section class="approach hidden" data-so-ctx="page" data-so-node="approach"></section>
<div class="gap"></div>
<section class="approach" id="shown" data-so-ctx="page" data-so-node="approach"></section>
<div class="gap"></div>
<script type="module" src="/bridge.js"></script></body></html>`;

/** A size beside the canvas (a measuring frame) and the canvas's own page. */
const HOST = `<!doctype html><title>host</title>
<iframe name="so-measure-a" src="/frame" style="width:390px;height:500px;border:0;display:block"></iframe>
<iframe name="so-canvas" src="/frame" style="width:390px;height:500px;border:0;display:block"></iframe>
<script>
  window.replies = [];
  window.addEventListener('message', (e) => window.replies.push(e.data));
  window.post = (i, type, payload) =>
    frames[i].postMessage({ protocolVersion: 1, sessionId: i === 0 ? 'so-measure-a' : 'so-canvas', type, payload }, '*');
</script>`;

const approach = { ctx: 'page', node: 'approach' };
const later = { ctx: 'page', node: 'later' };

describe.skipIf(!browserInstalled)('Show selection on a size beside the canvas (#5874)', () => {
  let browser: Awaited<ReturnType<typeof chromium.launch>>;
  let page: Page;
  let size: Frame;
  let canvas: Frame;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
    page = await browser.newPage({ reducedMotion: 'reduce' });
    const origin = 'http://compare-show.test';
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/bridge.js') return route.fulfill({ contentType: 'text/javascript', body: bridge });
      if (path === '/frame') return route.fulfill({ contentType: 'text/html', body: FRAME });
      return route.fulfill({ contentType: 'text/html', body: HOST });
    });
    await page.goto(`${origin}/`);
  }, 20000);

  afterAll(async () => {
    await browser?.close();
  });

  beforeEach(async () => {
    await page.evaluate(`window.replies = []; frames[0].location.reload(); frames[1].location.reload();`);
    await expect.poll(() => page.evaluate<number>(`window.replies.filter((m) => m.type === 'ready').length`), { timeout: 10_000 }).toBe(2);
    size = page.frames().find((f) => f.name() === 'so-measure-a')!;
    canvas = page.frames().find((f) => f.name() === 'so-canvas')!;
    // Each case starts at the top of the page, wherever a reload put it back.
    await Promise.all([size, canvas].map((f) => f.evaluate(`window.scrollTo({ top: 0, behavior: 'instant' })`)));
    // Both show their page as visitors see it, as Compare sizes' frames and a canvas in Preview do.
    await page.evaluate(`post(0, 'mode', { mode: 'preview' }); post(1, 'mode', { mode: 'preview' })`);
  });

  /** Where the element `id` is in the frame: its top and bottom, and the frame's height. */
  const placeOf = (frame: Frame, id: string) =>
    frame.evaluate<{ top: number; bottom: number; height: number } | null>(
      `(() => { const el = document.getElementById(${JSON.stringify(id)}); if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: innerHeight }; })()`
    );
  const inView = (at: { top: number; bottom: number; height: number } | null) => !!at && at.top >= 80 && at.bottom <= at.height;

  it('brings the copy this width shows into view, clear of the header that stays at the top', async () => {
    await page.evaluate(
      `post(0, 'track', { selected: ${JSON.stringify(approach)} }); post(0, 'scrollTo', { desc: ${JSON.stringify(approach)}, show: true })`
    );
    await expect.poll(async () => inView(await placeOf(size, 'shown')), { timeout: 5000 }).toBe(true);
    expect(await size.evaluate('scrollY')).toBeGreaterThan(1000);
  });

  it('holds it in view while the page settles, clear of a header that grows as the page scrolls', async () => {
    await size.evaluate(
      `addEventListener('scroll', () => { document.querySelector('header').style.height = scrollY > 300 ? '260px' : '80px'; })`
    );
    await page.evaluate(
      `post(0, 'track', { selected: ${JSON.stringify(approach)} }); post(0, 'scrollTo', { desc: ${JSON.stringify(approach)}, show: true })`
    );
    await expect
      .poll(
        async () => {
          const at = await placeOf(size, 'shown');
          return !!at && at.top >= 260 && at.bottom <= at.height;
        },
        { timeout: 5000 }
      )
      .toBe(true);
  });

  it('waits for a selection the page does not show yet, and shows it once it arrives', async () => {
    await page.evaluate(
      `post(0, 'track', { selected: ${JSON.stringify(later)} }); post(0, 'scrollTo', { desc: ${JSON.stringify(later)}, show: true })`
    );
    await page.evaluate(`post(1, 'scrollTo', { desc: ${JSON.stringify(later)}, show: true })`);
    await page.waitForTimeout(200);
    // The update arrives: the section is now on both pages, far down.
    const add = `(() => { const s = document.createElement('section'); s.id = 'later'; s.style.height = '120px'; s.dataset.soCtx = 'page'; s.dataset.soNode = 'later'; document.body.append(s); })()`;
    await Promise.all([size.evaluate(add), canvas.evaluate(add)]);
    await expect.poll(async () => inView(await placeOf(size, 'later')), { timeout: 5000 }).toBe(true);
    // The canvas's own page in Preview is the visitor's to scroll: it waited for nothing.
    expect(await canvas.evaluate('scrollY')).toBe(0);
  });
});
