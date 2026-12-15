/**
 * A page already open in a visitor's browser loads whole once a newer build of the website is published (#6452). Runs
 * the generated runtime/new-version.js in each browser engine installed beside a stand-in for SvelteKit 3.5.0's router, which shows a
 * page it already has from what it has: it calls beforeNavigate's callbacks, loads the page (at once, as for a page
 * visited or loaded ahead on hover), puts the address in the browser's history, waits for every onNavigate callback,
 * and only then puts the page in place. Like SvelteKit, it calls no beforeNavigate callback for a move that starts
 * while another is under way, names the move under way in `navigating`, saves where the page is scrolled for the
 * current history entry as the document unloads, and puts that back when a document starts on an entry carrying its
 * state. The stand-in for `updated` from $app/state asks _app/version.json as SvelteKit 3.5.0's does.
 *
 * The website serves one build at a time, and the test switches it from the old to the new, as publishing does.
 */
import { existsSync } from 'node:fs';
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NEW_VERSION_JS, NEW_VERSION_WAIT_MS } from '@generator/runtime-files';

const ORIGIN = 'https://site.test';

const OLD = { version: 'a1', fee: 'R2,350' };
const NEW = { version: 'b2', fee: 'R2,575' };

const NAVIGATION = `
export function beforeNavigate(fn) { window.befores.push(fn); }
export function onNavigate(fn) { window.onNavigates.push(fn); }
`;

/** SvelteKit 3.5.0's updated (src/runtime/app/state/client.svelte.js), with the build the page was loaded from. */
const STATE = `
export const navigating = { get complete() { return window.under_way?.complete ?? null; } };
let checking;
let current = false;
export const updated = {
  get current() { return current; },
  async check() {
    if (current) return true;
    return (checking ??= (async () => {
      try {
        const res = await fetch('/_app/version.json', { headers: { 'cache-control': 'no-cache' } });
        if (!res.ok) return false;
        const data = await res.json();
        return (current ||= data.version !== window.BUILD.version);
      } catch {
        return false;
      } finally {
        checking = undefined;
      }
    })());
  }
};
`;

/**
 * The router, as above. Every page it puts in place is logged in window.shown. window.loading names how long a page
 * takes to load by its path (none: at once).
 */
const ROUTER = `
const KEY = 'sveltekit:metadata';
window.befores = [];
window.onNavigates = [];
window.shown = [];
window.loading = {};
window.under_way = null;
window.document_id = Math.random();
let index = history.state?.[KEY]?.historyIndex;
if (index) {
  const kept = sessionStorage.getItem('scroll:' + index);
  if (kept) scrollTo({ top: Number(kept), behavior: 'instant' });
} else {
  index = Date.now();
  history.replaceState({ [KEY]: { historyIndex: index } }, '', location.href);
}
history.scrollRestoration = 'manual';
let current = new URL(location.href);
addEventListener('beforeunload', () => sessionStorage.setItem('scroll:' + index, String(scrollY)));
const draw = () => {
  document.getElementById('page').dataset.page = location.pathname;
  document.getElementById('fee').textContent = window.BUILD.fee;
};
async function navigate(type, url, replace = false) {
  let fulfil;
  const complete = new Promise((r) => (fulfil = r));
  const navigation = { type, from: { url: current }, to: { url }, willUnload: false, shallow: false, complete };
  if (!window.under_way) for (const fn of window.befores) fn({ ...navigation, cancel() {} });
  window.under_way = navigation;
  await new Promise((r) => setTimeout(r, window.loading[url.pathname] ?? 0));
  if (type !== 'popstate') {
    index = replace ? index : index + 1;
    history[replace ? 'replaceState' : 'pushState']({ [KEY]: { historyIndex: index } }, '', url);
  }
  await Promise.all(window.onNavigates.map((fn) => fn(navigation)));
  current = url;
  draw();
  if (type !== 'popstate') scrollTo({ top: 0, behavior: 'instant' });
  window.shown.push(url.pathname + url.search);
  if (window.under_way === navigation) window.under_way = null;
  fulfil();
}
document.addEventListener('click', (event) => {
  const a = event.target.closest('a');
  if (!a) return;
  event.preventDefault();
  navigate('link', new URL(a.href));
});
addEventListener('popstate', (event) => {
  index = event.state?.[KEY]?.historyIndex ?? index;
  navigate('popstate', new URL(location.href));
});
window.goto = (href, replace) => navigate('goto', new URL(href, location.href), replace);
`;

const page_html = (build: typeof OLD) => `<!doctype html><html><head><meta name="viewport" content="width=device-width">
<style>body { margin: 0; } .tall { height: 3000px; }</style>
<script>window.BUILD = ${JSON.stringify(build)};</script>
<script type="importmap">{"imports":{"$app/navigation":"/navigation.js","$app/state":"/state.js"}}</script>
<script>${ROUTER}</script>
<script type="module">import { loadNewVersion } from '/new-version.js'; loadNewVersion(); window.started = true;</script>
</head><body><main id="page">
<p>Home consultation <span id="fee">${build.fee}</span></p>
<a id="to-home" href="/">Home</a> <a id="to-fees" href="/fees/">See fees</a> <a id="to-book" href="/book/">Book a consultation</a>
<a id="to-visits" href="/planning/fees/#visits">Visits</a>
<div class="tall"></div><h2 id="visits">Visits</h2><div class="tall"></div>
</main></body></html>`;

let browser: Browser;
let page: Page;
/** The build the website serves. */
let serving = OLD;
/** How the website answers _app/version.json: at once, after so many milliseconds, or not at all. */
let answer: 'now' | number | 'never' = 'now';
let asked = 0;

const documentId = () => page.evaluate<number>('window.document_id');
const shown = () => page.evaluate<string[]>('window.shown');
const fee = () => page.evaluate<string>("document.getElementById('fee').textContent");
const scrolled = () => page.evaluate<number>('Math.round(scrollY)');
const started = () => page.waitForFunction('window.started === true');
/** Follows the link and waits for the page to be put in place without a load. */
async function follow(id: string) {
  const count = (await shown()).length;
  await page.click(`#${id}`);
  await page.waitForFunction(`window.shown.length > ${count}`);
}
/** Follows the link, or runs `act`, and waits for the page to load whole. */
async function loadWhole(act: () => Promise<unknown>) {
  const loaded = page.waitForEvent('load');
  await act();
  await loaded;
  await started();
}

const ENGINES: Array<[string, BrowserType]> = [
  ['Chromium', chromium],
  ['WebKit', webkit],
  ['Firefox', firefox]
];

for (const [name, engine] of ENGINES)
  describe.skipIf(!existsSync(engine.executablePath()))(`a page already open once a newer build is published, in ${name}`, () => {
    beforeAll(async () => {
      browser = await engine.launch({ headless: true });
      page = await browser.newPage({ viewport: { width: 390, height: 800 } });
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== ORIGIN) return route.abort();
        const script = (body: string) => route.fulfill({ contentType: 'text/javascript', body });
        if (url.pathname === '/new-version.js') return script(NEW_VERSION_JS);
        if (url.pathname === '/navigation.js') return script(NAVIGATION);
        if (url.pathname === '/state.js') return script(STATE);
        if (url.pathname === '/_app/version.json') {
          asked++;
          const build = serving;
          if (answer === 'never') return route.abort('internetdisconnected');
          if (typeof answer === 'number') await new Promise((r) => setTimeout(r, answer as number));
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: build.version }) });
        }
        return route.fulfill({ contentType: 'text/html', body: page_html(serving) });
      });
    }, 30000);
    beforeEach(async () => {
      serving = OLD;
      answer = 'now';
      await page.goto(`${ORIGIN}/`);
      await started();
      // The visitor has seen the fees and come back, as in the report.
      await follow('to-fees');
      await page.evaluate('history.back()');
      await page.waitForFunction("window.shown.at(-1) === '/'");
      asked = 0;
    });
    afterAll(async () => {
      await browser?.close();
    });

    it('shows a page from what the browser has while the website still serves the same build, asking once per move', async () => {
      const id = await documentId();
      await follow('to-fees');
      expect(await shown()).toEqual(['/fees/', '/', '/fees/']);
      expect(await documentId()).toBe(id);
      expect(await fee()).toBe(OLD.fee);
      expect(asked).toBe(1);
    });

    it('loads a page visited before whole once the website serves a newer build, and every page after agrees', async () => {
      await page.evaluate('scrollTo({ top: 1500, behavior: "instant" })');
      const length = await page.evaluate<number>('history.length');
      serving = NEW;
      await loadWhole(() => page.click('#to-fees'));
      expect(page.url()).toBe(`${ORIGIN}/fees/`);
      expect(await fee()).toBe(NEW.fee);
      // At the top of the page, not where the page left was scrolled to; and one history entry for the move, as before.
      expect(await scrolled()).toBe(0);
      expect(await page.evaluate<number>('history.length')).toBe(length);
      // The new build's page shows booking from the new build too, from what it has.
      const id = await documentId();
      await follow('to-book');
      expect(await documentId()).toBe(id);
      expect(await fee()).toBe(NEW.fee);
      // Back steps through the same history: to the fees, from what the new build has, then home, from the new build.
      await page.evaluate('history.back()');
      await page.waitForFunction("window.shown.at(-1) === '/fees/'");
      expect(await documentId()).toBe(id);
      await loadWhole(() => page.evaluate('history.back()'));
      expect(page.url()).toBe(`${ORIGIN}/`);
      expect(await fee()).toBe(NEW.fee);
    });

    it('loads a section of another page whole at that section', async () => {
      serving = NEW;
      await loadWhole(() => page.click('#to-visits'));
      expect(page.url()).toBe(`${ORIGIN}/planning/fees/#visits`);
      expect(await fee()).toBe(NEW.fee);
      const top = await page.evaluate<number>("Math.round(document.getElementById('visits').getBoundingClientRect().top)");
      expect(Math.abs(top)).toBeLessThan(2);
    });

    it('loads a page whole on Back and Forward once the website serves a newer build', async () => {
      serving = NEW;
      await loadWhole(() => page.evaluate('history.forward()'));
      expect(page.url()).toBe(`${ORIGIN}/fees/`);
      expect(await fee()).toBe(NEW.fee);
    });

    it('loads a page whole when the site’s own code moves to it', async () => {
      serving = NEW;
      await loadWhole(() => page.evaluate("void window.goto('/book/')"));
      expect(page.url()).toBe(`${ORIGIN}/book/`);
      expect(await fee()).toBe(NEW.fee);
    });

    it('leaves a change of the page’s own address in place, without asking', async () => {
      serving = NEW;
      const id = await documentId();
      await page.evaluate("void window.goto('/?q=visit', true)");
      await page.waitForFunction("window.shown.at(-1) === '/?q=visit'");
      expect(await documentId()).toBe(id);
      expect(asked).toBe(0);
    });

    it('loads the page the visitor moved on to, not the one whose answer came while they did', async () => {
      serving = NEW;
      answer = 300;
      await page.evaluate("window.loading['/book/'] = 600");
      await loadWhole(() =>
        page.evaluate("document.getElementById('to-fees').click(); setTimeout(() => document.getElementById('to-book').click(), 50)")
      );
      expect(page.url()).toBe(`${ORIGIN}/book/`);
      expect(await fee()).toBe(NEW.fee);
      expect(asked).toBe(1);
    });

    it('shows the page from what the browser has when no answer comes, and asks again on the next move', async () => {
      serving = NEW;
      answer = 'never';
      const id = await documentId();
      await follow('to-fees');
      expect(await documentId()).toBe(id);
      answer = 'now';
      await loadWhole(() => page.click('#to-book'));
      expect(page.url()).toBe(`${ORIGIN}/book/`);
      expect(await fee()).toBe(NEW.fee);
    });

    it('waits only a moment for a slow answer, and the next move loads whole once it has come', async () => {
      serving = NEW;
      answer = NEW_VERSION_WAIT_MS + 1500;
      const id = await documentId();
      const start = Date.now();
      await follow('to-fees');
      const waited = Date.now() - start;
      expect(waited).toBeGreaterThanOrEqual(NEW_VERSION_WAIT_MS - 50);
      expect(waited).toBeLessThan(NEW_VERSION_WAIT_MS + 1000);
      expect(await documentId()).toBe(id);
      // The answer comes after all: the next move loads whole without asking again.
      await page.waitForTimeout(2000);
      await loadWhole(() => page.click('#to-book'));
      expect(await fee()).toBe(NEW.fee);
      expect(asked).toBe(1);
    });
  });
