/**
 * A Cal.com booking embed as a visitor's browser runs it (#5782): the site frames the booking page as Cal.com's embed
 * does and answers its "ready" with Cal.com's fixed reply and the settings its ui call would send, to that frame alone.
 * app.cal.com is a stand-in here that behaves as Cal.com's page does: hidden until the page around it answers.
 */
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import { compile } from 'svelte/compiler';
import { chromium, type Browser, type Frame, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMBED_FRAME_FILE, EMBED_HELPER_FILE, embedFrameSvelte, embedJs } from '@generator/embed';
import { generateVisitorTextJs } from '@generator/index';
import { createStarterState } from '@catalogue/starters';

const browserInstalled = existsSync(chromium.executablePath());
const ORIGIN = 'https://site.test';
const GEN = '\0gen:';
const LINK = 'https://app.cal.com/harbour/intro';

/**
 * Cal.com's booking page, as far as the handshake goes: it says it is ready, and shows itself once answered. Before
 * that it sends what the frame must not answer: a message of another kind, and one that isn't Cal.com's.
 */
const CALCOM_PAGE = `<!doctype html><html><body style="visibility:hidden"><button>Pick a time</button><script>
	window.got = [];
	parent.postMessage({ originator: 'CAL', type: '__routeChanged', namespace: 'so-embed', fullType: 'CAL:so-embed:__routeChanged', data: {} }, '*');
	parent.postMessage({ originator: 'OTHER', type: '__iframeReady', namespace: 'so-embed', data: {} }, '*');
	window.addEventListener('message', (e) => {
		if (!e.data || e.data.originator !== 'CAL') return;
		window.got.push(e.data.arg === undefined ? e.data.method : e.data.method + ' ' + JSON.stringify(e.data.arg));
		if (e.data.method === 'parentKnowsIframeReady') document.body.style.visibility = 'visible';
	});
	parent.postMessage({ originator: 'CAL', type: '__iframeReady', namespace: 'so-embed', fullType: 'CAL:so-embed:__iframeReady', data: { isPrerendering: false } }, '*');
</script></body></html>`;
/** Another site's frame on the same page, pretending to be Cal.com's page, and noting whatever it is sent. */
const IMPOSTOR = `<!doctype html><script>
	window.got = [];
	window.addEventListener('message', (e) => window.got.push(e.data));
	parent.postMessage({ originator: 'CAL', type: '__iframeReady', namespace: 'so-embed', fullType: 'CAL:so-embed:__iframeReady', data: {} }, '*');
</script>`;

const HARNESS = `<script>
	import Embed from './${EMBED_FRAME_FILE}';
	let { frames = [] } = $props();
	let list = $state(frames);
	window.setProps = (i, next) => (list[i] = { ...list[i], ...next });
</script>

{#each list as props, i (i)}<Embed {...props} />{/each}
`;

async function bundle(): Promise<string> {
  const files = new Map<string, string>([
    ['Harness.svelte', HARNESS],
    [EMBED_FRAME_FILE, embedFrameSvelte(false)],
    [EMBED_HELPER_FILE, embedJs()],
    ['visitor-text.js', generateVisitorTextJs(createStarterState('business', 'Test Studio', false))]
  ]);
  const entry = [
    "import { mount } from 'svelte';",
    `import Harness from ${JSON.stringify(GEN + 'Harness.svelte')};`,
    "window.mountFrames = (frames) => mount(Harness, { target: document.getElementById('app'), props: { frames } });"
  ].join('\n');
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'frames',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === '\0entry' || id.startsWith(GEN)) return id;
          if (importer?.startsWith(GEN) && id.startsWith('.')) {
            const path = posix.join(posix.dirname(importer.slice(GEN.length)), id);
            if (files.has(path)) return GEN + path;
          }
          return null;
        },
        load(id) {
          if (id === '\0entry') return entry;
          if (!id.startsWith(GEN)) return null;
          const path = id.slice(GEN.length);
          const source = files.get(path)!;
          const code = path.endsWith('.svelte')
            ? compile(source, { filename: path, generate: 'client', runes: true, css: 'injected' }).js.code
            : source;
          return { code, moduleType: 'js' };
        }
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'esm', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The frame did not bundle');
  return chunk.code;
}

describe.skipIf(!browserInstalled)('a Cal.com booking embed in a browser (#5782)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  beforeAll(async () => {
    script = await bundle();
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  /** The site with the given embeds, every request off the site's own origin noted. */
  async function open(frames: Array<Record<string, unknown>>, before = ''): Promise<{ page: Page; requests: string[] }> {
    const page = await browser.newPage();
    const requests: string[] = [];
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === ORIGIN) {
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: script });
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><div id="app"></div></body></html>' });
      }
      requests.push(route.request().url());
      return route.fulfill({ contentType: 'text/html', body: url.origin === 'https://app.cal.com' ? CALCOM_PAGE : IMPOSTOR });
    });
    await page.goto(`${ORIGIN}/`);
    await page.addScriptTag({ url: '/app.js', type: 'module' });
    await page.waitForFunction('typeof window.mountFrames === "function"');
    if (before) await page.evaluate(before);
    await page.evaluate(`window.mountFrames(${JSON.stringify(frames)})`);
    return { page, requests };
  }

  /** The Cal.com frames on the page, in order. */
  const calcom = (page: Page): Frame[] => page.frames().filter((f) => f.url().startsWith('https://app.cal.com/'));
  const got = (frame: Frame) => frame.evaluate<unknown[]>('window.got');
  const shown = (frame: Frame) => frame.evaluate<string>('document.body.style.visibility');
  /** Long enough for any reply already sent to arrive. */
  const settle = (page: Page) => page.evaluate('new Promise((r) => setTimeout(r, 200))');

  it('frames the booking page as Cal.com’s embed does, and answers it once with the settings it takes', async () => {
    const { page } = await open([
      { url: `${LINK}?theme=dark&layout=week_view&hideEventTypeDetails=true`, title: 'Book', clickToLoad: false }
    ]);
    try {
      await expect.poll(() => calcom(page).length).toBe(1);
      const [frame] = calcom(page);
      await expect.poll(() => shown(frame)).toBe('visible');
      expect(await got(frame)).toEqual(['parentKnowsIframeReady', 'ui {"theme":"dark","layout":"week_view","hideEventTypeDetails":true}']);
      const iframe = page.locator('iframe');
      expect(await iframe.getAttribute('src')).toBe(
        `${LINK}/embed?embed=so-embed&theme=dark&layout=week_view&hideEventTypeDetails=true&embedType=inline`
      );
      expect(await iframe.getAttribute('name')).toBe('cal-embed=so-embed');
      expect(await iframe.getAttribute('allow')).toContain('payment');
      // The visitor's own link opens the booking page without the settings only the frame takes.
      expect(await page.getByRole('link', { name: /app\.cal\.com/ }).getAttribute('href')).toBe(LINK);
    } finally {
      await page.close();
    }
  });

  it('answers nothing but its own frame’s ready, and tells no other frame anything', async () => {
    // Another site's frame on the page says it is Cal.com's page before the booking frame loads.
    const impostor = `const f = document.createElement('iframe'); f.src = 'https://impostor.test/'; document.body.append(f);
      await new Promise((r) => f.addEventListener('load', r));`;
    const { page } = await open(
      [
        { url: LINK, title: 'Book', clickToLoad: false },
        { url: `${LINK}?theme=light`, title: 'Book again', clickToLoad: false }
      ],
      `(async () => { ${impostor} })()`
    );
    try {
      await expect.poll(() => calcom(page).length).toBe(2);
      const [first, second] = calcom(page);
      await expect.poll(() => got(first)).toEqual(['parentKnowsIframeReady']);
      await expect.poll(() => got(second)).toEqual(['parentKnowsIframeReady', 'ui {"theme":"light"}']);
      const other = page.frames().find((f) => f.url().startsWith('https://impostor.test/'))!;
      // Wait out any reply in flight: none comes.
      await settle(page);
      expect(await got(other)).toEqual([]);
      expect(await got(first)).toEqual(['parentKnowsIframeReady']);
    } finally {
      await page.close();
    }
  });

  it('answers a page the frame loads again, and makes a new frame for new settings', async () => {
    const { page } = await open([{ url: LINK, title: 'Book', clickToLoad: false }]);
    try {
      await expect.poll(() => calcom(page).length).toBe(1);
      await expect.poll(() => got(calcom(page)[0])).toEqual(['parentKnowsIframeReady']);
      // The page loaded again is a new document, answered once of its own.
      await calcom(page)[0].evaluate('window.old = true; location.reload()');
      await expect
        .poll(() =>
          calcom(page)[0]
            .evaluate<unknown>('window.old === undefined && window.got')
            .catch(() => null)
        )
        .toEqual(['parentKnowsIframeReady']);
      const before = await page.locator('iframe').elementHandle();
      await page.evaluate(`window.setProps(0, { url: '${LINK}?hideEventTypeDetails=true' })`);
      await expect
        .poll(() => page.locator('iframe').getAttribute('src'))
        .toBe(`${LINK}/embed?embed=so-embed&hideEventTypeDetails=true&embedType=inline`);
      expect(await before!.evaluate((el) => (el as unknown as { isConnected: boolean }).isConnected)).toBe(false);
      await expect
        .poll(() => got(calcom(page)[0]).catch(() => null))
        .toEqual(['parentKnowsIframeReady', 'ui {"hideEventTypeDetails":true}']);
      expect(await page.locator('iframe').count()).toBe(1);
    } finally {
      await page.close();
    }
  });

  it('answers nothing once the frame has gone to another site', async () => {
    const { page } = await open([{ url: `${LINK}?theme=dark`, title: 'Book', clickToLoad: false }]);
    try {
      await expect.poll(() => calcom(page).length).toBe(1);
      await expect.poll(() => got(calcom(page)[0])).toEqual(['parentKnowsIframeReady', 'ui {"theme":"dark"}']);
      // The same frame, now another site's page, says it is Cal.com's: it is not from app.cal.com, so it gets nothing.
      await calcom(page)[0].evaluate(`location.href = 'https://impostor.test/'`);
      const other = () => page.frames().find((f) => f.url().startsWith('https://impostor.test/'));
      await expect
        .poll(
          () =>
            other()
              ?.evaluate<unknown[]>('window.got')
              .catch(() => null) ?? null
        )
        .toEqual([]);
      await settle(page);
      expect(await other()!.evaluate<unknown[]>('window.got')).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it('loads nothing from Cal.com until Show is pressed', async () => {
    const { page, requests } = await open([{ url: LINK, title: 'Book a meeting' }]);
    try {
      const button = page.getByRole('button', { name: /Book a meeting/ });
      await button.waitFor();
      expect(requests).toEqual([]);
      await button.click();
      await expect.poll(() => calcom(page).length).toBe(1);
      await expect.poll(() => shown(calcom(page)[0])).toBe('visible');
      expect(requests).toEqual([`${LINK}/embed?embed=so-embed&embedType=inline`]);
    } finally {
      await page.close();
    }
  });
});
