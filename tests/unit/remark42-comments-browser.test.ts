/**
 * Remark42 comments (#5800, shared/comments-remark42.ts) in a real headless Chromium: the generated comment region and
 * Remark42 client, against a stand-in for a Remark42 server whose scripts behave as Remark42's own, in its 1.19 form and
 * the 1.12 to 1.18 one (fixtures/remark42-server.ts). Its script loads once for each server, each entry's thread is
 * mounted with the entry's canonical address and the last one's destroyed first, leaving no frames or listeners behind,
 * a script that can't be had can be tried again, the comments follow the page's palette, and nothing loads before the
 * visitor may see them.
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
import { REMARK42_FRAME, remark42Embed } from './fixtures/remark42-server';

const SITE = 'https://blog.test';
const HOST = 'https://remark42.example.org';
const OTHER = 'https://comments.example.net';
const words = builtInVisitorText('en') as Record<string, string>;

/** The region and the client a site with Remark42 comments holds, as one script: `window.navigate(props)` is a move to an entry's page. */
async function bundle(asks: boolean): Promise<string> {
  const state: ProjectState = applyOperations(createStarterState('journal', 'Studio', false), [
    {
      type: 'collection.update',
      collectionId: 'journal',
      comments: { provider: 'remark42', enabled: true, clickToLoad: true, settings: { host: HOST, siteId: 'blog' } }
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
    '\0client': files.get(`${RUNTIME_DIR}/${commentClientFile('remark42')}`)!,
    './visitor-text.js': files.get(`${RUNTIME_DIR}/visitor-text.js`)!,
    $app_env: 'export const dev = false;'
  };
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'remark42-comments',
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
  provider: 'Remark42',
  collectionId: 'journal',
  entryId: id,
  url: `${SITE}/journal/${id}/`,
  title: `Post ${id}`,
  language: 'en',
  scheme: 'light',
  clickToLoad: false,
  settings: { host: HOST, siteId: 'blog', ...settings },
  ...more
});

type Log = { runs: string[]; created: number; destroyed: number; listening: number };

describe.skipIf(!existsSync(chromium.executablePath()))('Remark42 comments on the published website', { timeout: 30_000 }, () => {
  let browser: Browser;
  let context: BrowserContext;
  let tab: Page;
  const scripts = {} as Record<'free' | 'asks', string>;
  /** The requests that went to a Remark42 server, less their query. */
  let asked: string[];
  let errors: string[];
  /** Answers a request to a Remark42 server in place of the stand-in, when it returns true. */
  let instead: (route: Route, url: URL) => boolean;
  let generation: 'modern' | 'legacy';

  beforeAll(async () => {
    [scripts.free, scripts.asks, browser] = await Promise.all([bundle(false), bundle(true), chromium.launch({ headless: true })]);
  }, 90_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(() => {
    [asked, errors, instead, generation] = [[], [], () => false, 'modern'];
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  async function open(site: 'free' | 'asks' = 'free', body = '<main id="comments"></main>') {
    context = await browser.newContext();
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(
      (url) => url.origin === HOST || url.origin === OTHER,
      (route) => {
        const url = new URL(route.request().url());
        asked.push(url.origin + url.pathname);
        if (instead(route, url)) return;
        if (url.pathname === '/web/embed.js') return route.fulfill({ contentType: 'text/javascript', body: remark42Embed(generation) });
        if (url.pathname === '/web/iframe.html') return route.fulfill({ contentType: 'text/html', body: REMARK42_FRAME });
        return route.fulfill({ status: 404, body: 'Not found' });
      }
    );
    await context.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/comments.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: scripts[site] })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Post</title></head><body>${body}<script src="/comments.js"></script></body></html>`
          })
    );
    await tab.goto(`${SITE}/journal/one/`);
  }
  const go = (props: Record<string, unknown> | null) => tab.evaluate(`window.navigate(${JSON.stringify(props)})`);
  const root = () => tab.frameLocator('.so-comments iframe').locator('#root');
  const shows = (id: string, host = HOST, site = 'blog') =>
    expect.poll(() => root().innerText()).toBe(`Comments of ${SITE}/journal/${id}/ for ${site} at ${host}`);
  const frames = () => tab.locator('iframe').count();
  const log = () => tab.evaluate<Log>('window.remark42Log');
  const theme = () => root().getAttribute('data-theme');
  const load = () => tab.getByRole('button', { name: words.commentsLoad });
  const runs = () => asked.filter((u) => u.endsWith('/web/embed.js'));
  /** Holds Remark42's script from the servers `match` picks until `arrive()`, which waits for every held one to be answered. */
  function hold(match: (url: URL) => boolean = () => true) {
    let release!: () => void;
    const held = new Promise<void>((go) => (release = go));
    const answers: Array<Promise<unknown>> = [];
    instead = (route, url) => {
      if (url.pathname !== '/web/embed.js' || !match(url)) return false;
      answers.push(held.then(() => route.fulfill({ contentType: 'text/javascript', body: remark42Embed(generation) })));
      return true;
    };
    return {
      async arrive() {
        release();
        await Promise.all(answers);
        await tab.waitForTimeout(100);
      }
    };
  }

  describe.each(['modern', 'legacy'] as const)('with Remark42’s %s script', (which) => {
    beforeEach(() => {
      generation = which;
    });

    it('loads its script once, mounts each entry’s thread in its place, and leaves no frame or listener of the last', async () => {
      await open();
      await go(entry('one'));
      await shows('one');
      // Told the entry's title and language, and its palette.
      expect(await root().getAttribute('data-title')).toBe('Post one');
      expect(await root().getAttribute('data-locale')).toBe('en');
      expect(await theme()).toBe('light');
      await go(entry('two'));
      await shows('two');
      expect(await frames()).toBe(1);
      expect(await log()).toMatchObject({ created: 2, destroyed: 1, listening: 1 });
      // Off every entry's page: nothing of the widget, and nothing told of the thread left in the global.
      await go(null);
      expect(await frames()).toBe(0);
      expect(await log()).toMatchObject({ created: 2, destroyed: 2, listening: 0 });
      expect(await tab.evaluate(`[document.getElementById('remark42'), 'remark_config' in window]`)).toEqual([null, false]);
      await go(entry('one'));
      await shows('one');
      await go(entry('three', { language: 'pt-BR' }));
      await shows('three');
      expect(await root().getAttribute('data-locale')).toBe('bp');
      expect(await frames()).toBe(1);
      expect(await log()).toMatchObject({ runs: [HOST], created: 4, destroyed: 3, listening: 1 });
      expect(runs()).toEqual([`${HOST}/web/embed.js`]);
      expect(await tab.locator('script[src$="/web/embed.js"]').count()).toBe(1);
      // The ID it mounts into is only ever held while it mounts.
      expect(await tab.evaluate(`document.getElementById('remark42')`)).toBeNull();
    });

    it('mounts the page moved to, not the one left, when the script comes after the move', async () => {
      const script = hold();
      await open();
      await go(entry('one'));
      await expect.poll(() => runs().length).toBe(1);
      await go(entry('two'));
      await script.arrive();
      await shows('two');
      expect(await frames()).toBe(1);
      // The left page's script never ran: only the one asked for the page moved to did.
      expect(await log()).toMatchObject({ runs: [HOST], created: 1, destroyed: 0, listening: 1 });
      await go(null);
      expect(await log()).toMatchObject({ destroyed: 1, listening: 0 });
      expect(await frames()).toBe(0);
    });

    it('runs nothing, mounts nothing and throws nothing when the page is left before the script comes, whatever the next page has', async () => {
      const script = hold();
      await open();
      await go(entry('one'));
      await expect.poll(() => runs().length).toBe(1);
      await go(null);
      // A page of the author's own, with the ID Remark42 mounts into.
      await tab.evaluate(`document.body.append(Object.assign(document.createElement('div'), { id: 'remark42' }))`);
      await script.arrive();
      expect(await tab.evaluate('window.remark42Log')).toBeUndefined();
      expect(await frames()).toBe(0);
      expect(await tab.evaluate(`['remark_config' in window, document.querySelectorAll('[id="remark42"]').length]`)).toEqual([false, 1]);
      expect(asked.filter((u) => u.endsWith('iframe.html'))).toEqual([]);
      // Back on an entry page, it loads and mounts afresh.
      await tab.evaluate(`document.getElementById('remark42').remove()`);
      instead = () => false;
      await go(entry('two'));
      await shows('two');
      expect(await log()).toMatchObject({ runs: [HOST], created: 1, listening: 1 });
    });

    it('loads a second server’s script for another collection, and goes back to the first’s without loading it again', async () => {
      await open();
      await go(entry('one'));
      await shows('one');
      await go(entry('own', {}, { host: OTHER, siteId: 'notes' }));
      await shows('own', OTHER, 'notes');
      await go(entry('two'));
      await shows('two');
      expect(await frames()).toBe(1);
      expect(await log()).toMatchObject({ runs: [HOST, OTHER], created: 3, destroyed: 2, listening: 1 });
      expect(runs()).toEqual([`${HOST}/web/embed.js`, `${OTHER}/web/embed.js`]);
    });

    it('follows the page’s palette in place, unless the collection chose one', async () => {
      await open();
      await go(entry('one', { scheme: 'toggle' }));
      await shows('one');
      await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
      await expect.poll(theme).toBe('dark');
      // In place: no widget made again.
      expect(await log()).toMatchObject({ created: 1 });
      await go(entry('two', { scheme: 'toggle' }));
      await shows('two');
      expect(await theme()).toBe('dark');
      await go(entry('three', { scheme: 'toggle' }, { theme: 'light' }));
      await shows('three');
      expect(await theme()).toBe('light');
      await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'light')`);
      await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
      await tab.waitForTimeout(100);
      expect(await theme()).toBe('light');
      // Match the page, chosen, follows it.
      await go(entry('four', { scheme: 'toggle' }, { theme: 'auto' }));
      await shows('four');
      expect(await theme()).toBe('dark');
    });
  });

  it('loads another server’s script without waiting on one that stalled, and never runs the stalled one', async () => {
    const stalled = hold((url) => url.origin === HOST);
    await open();
    await go(entry('one'));
    await expect.poll(() => runs().length).toBe(1);
    await go(entry('own', {}, { host: OTHER, siteId: 'notes' }));
    await shows('own', OTHER, 'notes');
    await stalled.arrive();
    expect(await log()).toMatchObject({ runs: [OTHER], created: 1, listening: 1 });
    expect(await frames()).toBe(1);
  });

  it('keeps each server’s script reading its own address as threads of both come and go', async () => {
    await open();
    await go(entry('one'));
    await shows('one');
    const script = hold((url) => url.origin === OTHER);
    await go(entry('own', {}, { host: OTHER, siteId: 'notes' }));
    await expect.poll(() => runs().length).toBe(2);
    // Back to the first server, whose script is here, while the second's is on its way.
    await go(entry('two'));
    await shows('two');
    await go(entry('own', {}, { host: OTHER, siteId: 'notes' }));
    await script.arrive();
    await shows('own', OTHER, 'notes');
    expect(await log()).toMatchObject({ runs: [HOST, OTHER], listening: 1 });
    expect(await tab.locator('iframe').getAttribute('src')).toMatch(new RegExp(`^${OTHER}/web/iframe\\.html\\?`));
    await go(entry('three'));
    await shows('three');
  });

  it('puts back the page’s own remark_config, which it may not take away', async () => {
    const own = { host: 'https://mine.example', site_id: 'mine' };
    await open('free', `<script>var remark_config = ${JSON.stringify(own)}</script><main id="comments"></main>`);
    await go(entry('one', { scheme: 'toggle' }));
    await shows('one');
    expect(await tab.evaluate('window.remark_config')).toEqual(own);
    await go(entry('two', { scheme: 'toggle' }));
    await shows('two');
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
    await expect.poll(theme).toBe('dark');
    await go(null);
    expect(await tab.evaluate('window.remark_config')).toEqual(own);
  });

  it('tells Remark42 the entry’s language as it knows it, and English for one it doesn’t', async () => {
    await open();
    for (const [i, [language, code]] of [
      ['uk-UA', 'ua'],
      ['zh-Hant', 'zh-tw'],
      ['ZH-tw', 'zh-tw'],
      ['zh-CN', 'zh'],
      ['de-AT', 'de'],
      ['pt-PT', 'bp'],
      ['pt', 'bp'],
      ['xx', 'en']
    ].entries()) {
      await go(entry(`l${i}`, { language }));
      await shows(`l${i}`);
      expect(await root().getAttribute('data-locale')).toBe(code);
    }
  });

  it('keeps a chosen dark theme on a light page, whatever the page moves to', async () => {
    await open();
    await go(entry('one', { scheme: 'toggle' }, { theme: 'dark' }));
    await shows('one');
    expect(await theme()).toBe('dark');
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'light')`);
    await tab.waitForTimeout(100);
    expect(await theme()).toBe('dark');
    expect(await log()).toMatchObject({ created: 1 });
  });

  it('offers Load comments again when the script can’t be had, and loads it on a press once it can', async () => {
    instead = (route, url) => {
      if (url.pathname !== '/web/embed.js') return false;
      void route.fulfill({ status: 521, body: 'error code: 521' });
      return true;
    };
    await open();
    await go(entry('one'));
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(await tab.getByRole('alert').innerText()).toBe(words.actionFailed);
    expect(await frames()).toBe(0);
    expect(await tab.locator('script[src$="/web/embed.js"]').count()).toBe(0);
    instead = () => false;
    await load().click();
    await shows('one');
    expect(runs()).toHaveLength(2);
  });

  it.each([
    ['runs but is not Remark42’s', 'window.notRemark42 = true'],
    ['throws as it mounts', 'window.REMARK42 = { createInstance() { throw new Error("Remark42: Site ID is undefined.") } }']
  ])('offers Load comments again, and again on a press, for a script that %s, and loads Remark42’s once it is back', async (_, body) => {
    instead = (route, url) => {
      if (url.pathname !== '/web/embed.js') return false;
      void route.fulfill({ contentType: 'text/javascript', body });
      return true;
    };
    await open();
    await go(entry('one'));
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(await tab.getByRole('alert').innerText()).toBe(words.actionFailed);
    expect(await frames()).toBe(0);
    await load().click();
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(await tab.getByRole('alert').innerText()).toBe(words.actionFailed);
    expect(await frames()).toBe(0);
    instead = () => false;
    await load().click();
    await shows('one');
  });

  it('takes no other server’s script for this one’s when this one’s is not Remark42’s', async () => {
    await open();
    await go(entry('one'));
    await shows('one');
    instead = (route, url) => {
      if (url.origin !== OTHER) return false;
      void route.fulfill({ contentType: 'text/javascript', body: 'window.notRemark42 = true' });
      return true;
    };
    await go(entry('own', {}, { host: OTHER }));
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(await frames()).toBe(0);
    expect(asked.filter((u) => u.includes('iframe.html'))).toEqual([`${HOST}/web/iframe.html`]);
  });

  it('mounts nowhere on a page that has an element of its own with Remark42’s ID, and says why', async () => {
    await open('free', '<div id="remark42"></div><main id="comments"></main>');
    const said: string[] = [];
    tab.on('console', (m) => m.type() === 'error' && said.push(m.text()));
    await go(entry('one'));
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(asked).toEqual([]);
    expect(said.join('\n')).toContain('another element with the ID remark42');
  });

  it('mounts in the palette the page moved to while the script was on its way', async () => {
    const script = hold();
    await open();
    await go(entry('one', { scheme: 'toggle' }));
    await expect.poll(() => runs().length).toBe(1);
    await tab.evaluate(`document.documentElement.setAttribute('data-so-theme', 'dark')`);
    await expect.poll(() => tab.evaluate('window.remark_config?.theme')).toBe('dark');
    await script.arrive();
    await shows('one');
    expect(await theme()).toBe('dark');
    expect(await log()).toMatchObject({ created: 1 });
  });

  it('runs nothing when the visitor takes their yes back while the script is on its way', async () => {
    const script = hold();
    await open('asks');
    const answer = (value: string) =>
      tab.evaluate(
        `document.documentElement.setAttribute('${CONSENT_PURPOSE_ATTRS.analytics}', '${value}'); document.dispatchEvent(new CustomEvent('${CONSENT_CHOICE_EVENT}'))`
      );
    await go(entry('one'));
    await answer('accept');
    await expect.poll(() => runs().length).toBe(1);
    await answer('reject');
    expect(await tab.evaluate(`'remark_config' in window`)).toBe(false);
    await script.arrive();
    expect(await tab.evaluate('window.remark42Log')).toBeUndefined();
    expect(await frames()).toBe(0);
    expect(asked).toEqual([`${HOST}/web/embed.js`]);
  });

  it('asks Remark42 for nothing before the visitor’s yes and their press, and goes at once when they take it back', async () => {
    await open('asks');
    const answer = (value: string) =>
      tab.evaluate(
        `document.documentElement.setAttribute('${CONSENT_PURPOSE_ATTRS.analytics}', '${value}'); document.dispatchEvent(new CustomEvent('${CONSENT_CHOICE_EVENT}'))`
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
    expect(await frames()).toBe(0);
    expect(await log()).toMatchObject({ listening: 0 });
    // A later yes waits for a press of its own.
    asked.length = 0;
    await answer('accept');
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(asked).toEqual([]);
  });
});
