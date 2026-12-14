/**
 * Cusdis comments (#5802, shared/comments-cusdis.ts) in a real headless Chromium: the generated comment region and
 * Cusdis client, against a stand-in for a Cusdis server whose scripts behave as Cusdis's own (fixtures/cusdis-server.ts)
 * and, as a self-hosted one's are, are served without CORS headers. Each entry's thread is drawn as its own, a move to
 * another entry draws the next one and leaves nothing of the last, a script that can't be fetched can be tried again,
 * the comments follow the page's palette, and nothing loads before the visitor may see them.
 */
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';
import { compile } from 'svelte/compiler';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { RUNTIME_DIR, generateProject } from '@generator/index';
import { COMMENT_REGION_FILE, commentClientFile } from '@generator/comments';
import { CONSENT_CHOICE_EVENT } from '@generator/turnstile';
import { CONSENT_PURPOSE_ATTRS } from '@shared/integrations';
import { builtInVisitorText } from '@shared/visitor-text';
import { CUSDIS_FRAME_SCRIPT, CUSDIS_PAGE_SCRIPT } from './fixtures/cusdis-server';

const SITE = 'https://blog.test';
const CLOUD = 'https://cusdis.com';
const HOST = 'https://cusdis.example.org';
const APP_ID = '0f2b9a4e-5c1d-4e8a-9b37-6d1f2a3c4b5e';
const words = builtInVisitorText('en') as Record<string, string>;

/** The region and the client a site with Cusdis comments holds, as one script: `window.navigate(props)` is a move to an entry's page. */
async function bundle(asks: boolean): Promise<string> {
  const state: ProjectState = applyOperations(createStarterState('journal', 'Studio', false), [
    {
      type: 'collection.update',
      collectionId: 'journal',
      comments: { provider: 'cusdis', enabled: true, clickToLoad: true, settings: { appId: APP_ID } }
    } as EditOperation,
    ...(asks ? [{ type: 'site.update' as const, privacyConsent: true }] : [])
  ]).state;
  const files = generateProject(state);
  const modules: Record<string, string> = {
    '\0entry': `import { flushSync, mount, unmount } from 'svelte'; import Region from '\\0region';
let shown = null;
window.navigate = (props) => {
	if (shown) unmount(shown);
	shown = props ? mount(Region, { target: document.getElementById('comments'), props: { ...props, load: () => import('\\0client') } }) : null;
	flushSync();
};`,
    '\0region': compile(files.get(`${RUNTIME_DIR}/${COMMENT_REGION_FILE}`)!, {
      filename: COMMENT_REGION_FILE,
      generate: 'client',
      css: 'injected',
      runes: true
    }).js.code,
    '\0client': files.get(`${RUNTIME_DIR}/${commentClientFile('cusdis')}`)!,
    './visitor-text.js': files.get(`${RUNTIME_DIR}/visitor-text.js`)!,
    $app_env: 'export const dev = false;'
  };
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'cusdis-comments',
        resolveId: (id) => (id === '$app/env' ? '$app_env' : id in modules ? id : null),
        load: (id) => modules[id] ?? null
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The region did not bundle');
  return chunk.code;
}

/** An entry's region props, as its page gives them. */
const entry = (id: string, more: Record<string, unknown> = {}, settings: Record<string, string> = {}) => ({
  provider: 'Cusdis',
  collectionId: 'journal',
  entryId: id,
  url: `${SITE}/journal/${id}/`,
  title: `Post ${id}`,
  language: 'en',
  scheme: 'light',
  clickToLoad: false,
  settings: { appId: APP_ID, ...settings },
  ...more
});

describe.skipIf(!existsSync(chromium.executablePath()))('Cusdis comments on the published website', { timeout: 30_000 }, () => {
  let browser: Browser;
  let context: BrowserContext;
  let tab: Page;
  const scripts = {} as Record<'free' | 'asks', string>;
  /** The requests that went to a Cusdis server, less their query. */
  let asked: string[];
  let errors: string[];
  /** Answers a request to a Cusdis server in place of the stand-in, when it returns true. */
  let instead: (route: Route, url: URL) => boolean;

  beforeAll(async () => {
    [scripts.free, scripts.asks, browser] = await Promise.all([bundle(false), bundle(true), chromium.launch({ headless: true })]);
  }, 90_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(() => {
    [asked, errors, instead] = [[], [], () => false];
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  async function open(site: 'free' | 'asks' = 'free', scheme: 'light' | 'dark' = 'light') {
    context = await browser.newContext({ colorScheme: scheme });
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(
      (url) => url.origin === CLOUD || url.origin === HOST,
      (route) => {
        const url = new URL(route.request().url());
        asked.push(url.origin + url.pathname);
        if (instead(route, url)) return;
        if (url.pathname === '/js/cusdis.es.js') return route.fulfill({ contentType: 'text/javascript', body: CUSDIS_PAGE_SCRIPT });
        if (url.pathname === '/js/iframe.umd.js') return route.fulfill({ contentType: 'text/javascript', body: CUSDIS_FRAME_SCRIPT });
        // Only Cusdis's API answers other origins.
        return route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { text: `Comments of ${url.searchParams.get('pageId')} for ${url.searchParams.get('appId')}` }
        });
      }
    );
    await context.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/comments.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: scripts[site] })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Post</title></head><body><main id="comments"></main><script src="/comments.js"></script></body></html>'
          })
    );
    await tab.goto(`${SITE}/journal/one/`);
  }
  const go = (props: Record<string, unknown> | null) => tab.evaluate(`window.navigate(${JSON.stringify(props)})`);
  const root = () => tab.frameLocator('#cusdis_thread iframe').locator('#root');
  const shows = (id: string) => expect.poll(() => root().innerText()).toBe(`Comments of journal/${id} for ${APP_ID}`);
  const thread = () => tab.evaluate<Record<string, string>>(`({ ...document.querySelector('#cusdis_thread').dataset })`);
  const threads = () => tab.locator('#cusdis_thread').count();
  const theme = () => root().getAttribute('data-theme');
  const load = () => tab.getByRole('button', { name: words.commentsLoad });

  it('draws the entry’s thread, and on each move the next one’s in its place, leaving nothing of Cusdis’s behind', async () => {
    await open();
    await go(entry('one'));
    await shows('one');
    expect(await thread()).toEqual({
      host: CLOUD,
      appId: APP_ID,
      pageId: 'journal/one',
      pageUrl: `${SITE}/journal/one/`,
      pageTitle: 'Post one',
      theme: 'light'
    });
    const height = () => tab.evaluate(`document.querySelector('#cusdis_thread iframe').style.height`);
    await expect.poll(height).toBe('321px');
    // The next thread has no comments to show yet: it has nothing of the last, its height included.
    let answer!: () => void;
    const held = new Promise<void>((go) => (answer = go));
    instead = (route, url) => {
      if (url.pathname !== '/api/open/comments') return false;
      void held.then(() => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { text: 'Comments of two' } }));
      return true;
    };
    await go(entry('two'));
    await expect.poll(() => asked.filter((u) => u.endsWith('/api/open/comments')).length).toBe(2);
    expect(await thread()).toMatchObject({ pageId: 'journal/two', pageTitle: 'Post two', pageUrl: `${SITE}/journal/two/` });
    expect(await root().innerText()).toBe('');
    expect(await height()).toBe('');
    answer();
    await expect.poll(() => root().innerText()).toBe('Comments of two');
    instead = () => false;
    // Off every entry's page, and back to the first.
    await go(null);
    expect(await threads()).toBe(0);
    expect(await tab.locator('iframe').count()).toBe(0);
    await go(entry('one'));
    await shows('one');
    expect(await threads()).toBe(1);
    // Each of its scripts loads once for each thread drawn.
    for (const script of ['cusdis.es.js', 'iframe.umd.js']) expect(asked.filter((u) => u.endsWith(script))).toHaveLength(3);
    await go(null);
    expect(
      await tab.evaluate(
        `['CUSDIS' in window, 'renderCusdis' in window, document.querySelectorAll('iframe, script[src*="cusdis"]').length]`
      )
    ).toEqual([false, false, 0]);
  });

  it('draws nothing for a page left while Cusdis’s script was on its way, and the page moved to once it comes', async () => {
    let arrive!: () => void;
    const held = new Promise<void>((go) => (arrive = go));
    instead = (route, url) => {
      if (url.pathname !== '/js/cusdis.es.js') return false;
      void held.then(() => route.fulfill({ contentType: 'text/javascript', body: CUSDIS_PAGE_SCRIPT }));
      return true;
    };
    await open();
    await go(entry('one'));
    await expect.poll(() => asked.length).toBe(1);
    await go(entry('two'));
    arrive();
    await shows('two');
    expect(await threads()).toBe(1);
    expect(await tab.locator('iframe').count()).toBe(1);
    expect(asked.filter((u) => !u.endsWith('cusdis.es.js'))).toEqual([`${CLOUD}/js/iframe.umd.js`, `${CLOUD}/api/open/comments`]);
  });

  it('loads a server of the author’s own, whose scripts send no CORS headers, and then another collection’s from Cusdis Cloud', async () => {
    await open();
    await go(entry('own', {}, { host: HOST }));
    await shows('own');
    expect(asked).toEqual([`${HOST}/js/cusdis.es.js`, `${HOST}/js/iframe.umd.js`, `${HOST}/api/open/comments`]);
    asked.length = 0;
    await go(entry('cloud'));
    await shows('cloud');
    expect(asked).toEqual([`${CLOUD}/js/cusdis.es.js`, `${CLOUD}/js/iframe.umd.js`, `${CLOUD}/api/open/comments`]);
  });

  it.each(['cusdis.es.js', 'iframe.umd.js'])(
    'offers Load comments again when %s can’t be had, and loads on a press once it can',
    async (script) => {
      instead = (route, url) => {
        if (url.pathname !== `/js/${script}`) return false;
        void route.fulfill({ status: 521, body: 'error code: 521' });
        return true;
      };
      await open();
      await go(entry('one'));
      await expect.poll(() => load().isVisible()).toBe(true);
      expect(await tab.getByRole('alert').innerText()).toBe(words.actionFailed);
      expect(await threads()).toBe(0);
      instead = () => false;
      await load().click();
      await shows('one');
    }
  );

  it('loads the next page’s server without waiting on the last page’s', async () => {
    const held: Route[] = [];
    instead = (route, url) => url.origin === HOST && !!held.push(route);
    await open();
    await go(entry('own', {}, { host: HOST }));
    await expect.poll(() => held.length).toBe(1);
    await go(entry('cloud'));
    await shows('cloud');
    for (const route of held) await route.abort().catch(() => {});
    await tab.waitForTimeout(100);
    await shows('cloud');
    expect(await load().count()).toBe(0);
  });

  it('keeps a title or an address from ending Cusdis’s inline script', async () => {
    await open();
    const title = 'How </script><script>parent.broken = true</script> & <!-- <b>tags</b> work';
    const url = `${SITE}/journal/one/?q=</script><script>parent.broken=true</script>`;
    await go(entry('one', { title, url }));
    await shows('one');
    expect(await tab.evaluate('window.broken')).toBeUndefined();
    // Cusdis is told both whole, as the entry has them.
    const told = await root().evaluate(() => (window as unknown as { __DATA__: Record<string, string> }).__DATA__);
    expect(told).toEqual(await thread());
    expect(told).toMatchObject({ pageTitle: title, pageUrl: url });
  });

  it('follows the page’s palette in place, each thread its own, unless the collection chose one', async () => {
    await open();
    await go(entry('one', { scheme: 'toggle' }));
    await shows('one');
    expect(await theme()).toBe('light');
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
    await expect.poll(theme).toBe('dark');
    // In place: nothing loaded again.
    expect(asked.filter((u) => u.endsWith('iframe.umd.js'))).toHaveLength(1);
    await go(entry('two', { scheme: 'toggle' }));
    await shows('two');
    expect(await theme()).toBe('dark');
    // The visitor's choice on the switch wins over the device.
    await tab.emulateMedia({ colorScheme: 'dark' });
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'light')`);
    await expect.poll(theme).toBe('light');
    await go(entry('three', { scheme: 'toggle' }, { theme: 'dark' }));
    await shows('three');
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'light')`);
    await tab.waitForTimeout(100);
    expect(await theme()).toBe('dark');
  });

  it('tells a thread its palette again when it changed before the iframe could listen', async () => {
    let arrive!: () => void;
    const held = new Promise<void>((go) => (arrive = go));
    instead = (route, url) => {
      if (url.pathname !== '/js/iframe.umd.js') return false;
      void held.then(() => route.fulfill({ contentType: 'text/javascript', body: CUSDIS_FRAME_SCRIPT }));
      return true;
    };
    await open();
    await go(entry('one', { scheme: 'system' }));
    await expect.poll(() => asked.some((u) => u.endsWith('iframe.umd.js'))).toBe(true);
    await tab.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(async () => (await thread()).theme).toBe('dark');
    arrive();
    await shows('one');
    await expect.poll(theme).toBe('dark');
  });

  it('asks Cusdis for nothing before the visitor’s yes and their press, and goes at once when they take it back', async () => {
    await open('asks');
    const answer = (value: string) =>
      tab.evaluate(
        ([attr, event, v]) => {
          document.documentElement.setAttribute(attr, v);
          document.dispatchEvent(new CustomEvent(event));
        },
        [CONSENT_PURPOSE_ATTRS.analytics, CONSENT_CHOICE_EVENT, value]
      );
    await go(entry('one', { clickToLoad: true }));
    await expect.poll(() => tab.getByRole('button', { name: words.consentSettings }).isVisible()).toBe(true);
    expect(await load().count()).toBe(0);
    await answer('accept');
    await expect.poll(() => load().isVisible()).toBe(true);
    await tab.waitForTimeout(100);
    expect(asked).toEqual([]);
    await load().click();
    await shows('one');
    await answer('reject');
    expect(await threads()).toBe(0);
    expect(await tab.locator('iframe').count()).toBe(0);
  });
});
