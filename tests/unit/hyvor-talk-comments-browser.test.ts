/**
 * Hyvor Talk comments (#5799, shared/comments-hyvor-talk.ts) in a real headless Chromium: the generated comment region
 * and Hyvor Talk client, against a stand-in for its embed module (fixtures/hyvor-talk-server.ts). Each entry's thread is
 * an element of its own, a move to another entry draws the next one in its place, a module that can't be fetched can be
 * tried again, the comments follow the page's palette, and nothing loads before the visitor may see them.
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
import { HYVOR_TALK_EMBED } from './fixtures/hyvor-talk-server';

const SITE = 'https://blog.test';
const HYVOR = 'https://talk.hyvor.com';
const EMBED = `${HYVOR}/embed/embed.js`;
const words = builtInVisitorText('en') as Record<string, string>;

/** The region and the client a site with Hyvor Talk comments holds, as one script: `window.navigate(props)` is a move to an entry's page. */
async function bundle(asks: boolean): Promise<string> {
  const state: ProjectState = applyOperations(createStarterState('journal', 'Studio', false), [
    {
      type: 'collection.update',
      collectionId: 'journal',
      comments: { provider: 'hyvor-talk', enabled: true, clickToLoad: true, settings: { websiteId: '1234' } }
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
    '\0client': files.get(`${RUNTIME_DIR}/${commentClientFile('hyvor-talk')}`)!,
    './visitor-text.js': files.get(`${RUNTIME_DIR}/visitor-text.js`)!,
    $app_env: 'export const dev = false;'
  };
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hyvor-talk-comments',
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
  provider: 'Hyvor Talk',
  collectionId: 'journal',
  entryId: id,
  url: `${SITE}/journal/${id}/`,
  title: `Post ${id}`,
  language: 'en-GB',
  scheme: 'light',
  clickToLoad: false,
  settings: { websiteId: '1234', ...settings },
  ...more
});

describe.skipIf(!existsSync(chromium.executablePath()))('Hyvor Talk comments on the published website', { timeout: 30_000 }, () => {
  let browser: Browser;
  let context: BrowserContext;
  let tab: Page;
  const scripts = {} as Record<'free' | 'asks', string>;
  let asked: string[];
  let errors: string[];
  /** Answers a request to Hyvor Talk in place of the stand-in, when it returns true. */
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

  async function open(site: 'free' | 'asks' = 'free') {
    context = await browser.newContext({ colorScheme: 'light' });
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(
      (url) => url.origin === HYVOR,
      (route) => {
        const url = new URL(route.request().url());
        asked.push(url.href);
        if (instead(route, url)) return;
        return route.fulfill({
          contentType: 'text/javascript',
          headers: { 'access-control-allow-origin': '*' },
          body: HYVOR_TALK_EMBED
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
  const element = () => tab.locator('hyvor-talk-comments');
  const shows = (id: string) => expect.poll(() => element().allInnerTexts()).toEqual([`Comments of journal/${id} for 1234`]);
  const attributes = () =>
    tab.evaluate<Record<string, string>>(
      `Object.fromEntries([...document.querySelector('hyvor-talk-comments').attributes].map((a) => [a.name, a.value]))`
    );
  const load = () => tab.getByRole('button', { name: words.commentsLoad });

  it('keys each entry’s thread by its own ID, one element at a time across moves, loading the module once', async () => {
    await open();
    await go(entry('one'));
    await shows('one');
    expect(await attributes()).toEqual({
      'website-id': '1234',
      'page-id': 'journal/one',
      'page-url': `${SITE}/journal/one/`,
      'page-title': 'Post one',
      'page-language': 'en-us',
      colors: 'light'
    });
    await go(entry('two'));
    await shows('two');
    await go(null);
    expect(await element().count()).toBe(0);
    // The same entry under a new address keeps its thread.
    await go(entry('one', { url: `${SITE}/journal/renamed/` }));
    await shows('one');
    expect(await attributes()).toMatchObject({ 'page-id': 'journal/one', 'page-url': `${SITE}/journal/renamed/` });
    expect(asked).toEqual([EMBED]);
  });

  it('draws only the page moved to when one is left while the module was on its way', async () => {
    let arrive!: () => void;
    const held = new Promise<void>((done) => (arrive = done));
    instead = (route) => {
      void held.then(() =>
        route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: HYVOR_TALK_EMBED })
      );
      return true;
    };
    await open();
    await go(entry('one'));
    await expect.poll(() => asked.length).toBe(1);
    await go(entry('two'));
    arrive();
    await shows('two');
    expect(asked).toEqual([EMBED]);
  });

  it('offers to load again when the module can’t be fetched, and then shows the comments', async () => {
    let down = true;
    instead = (route) => {
      if (!down) return false;
      void route.fulfill({ status: 503, body: '' });
      return true;
    };
    await open();
    await go(entry('one'));
    await tab.getByRole('alert').waitFor();
    expect(await tab.locator('script[src*="hyvor"]').count()).toBe(0);
    down = false;
    await load().click();
    await shows('one');
    expect(asked).toEqual([EMBED, `${EMBED}?retry=1`]);
  });

  it('offers to load again when the module never answers', async () => {
    instead = () => true;
    await open();
    await tab.clock.install();
    await go(entry('one'));
    await expect.poll(() => asked.length).toBe(1);
    await tab.clock.runFor(30_001);
    await tab.getByRole('alert').waitFor();
  });

  it('moves the palette in place', async () => {
    await open();
    await go(entry('one', { scheme: 'system' }));
    await shows('one');
    const first = await element().elementHandle();
    await tab.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => element().locator('p').getAttribute('data-theme')).toBe('dark');
    expect(await tab.evaluate((el) => (el as unknown as { isConnected: boolean }).isConnected, first)).toBe(true);
  });

  it('hands the collection’s loading mode to the element', async () => {
    await open();
    await go(entry('one', {}, { loading: 'manual' }));
    await expect.poll(() => element().getAttribute('loading')).toBe('manual');
    expect(await element().innerText()).toBe('');
    await element().evaluate((el) => (el as unknown as { load(): void }).load());
    await shows('one');
  });

  it('asks Hyvor Talk for nothing before the visitor presses, or before they accept', async () => {
    await open();
    await go(entry('one', { clickToLoad: true }));
    await load().waitFor();
    expect(asked).toEqual([]);
    await load().click();
    await shows('one');
    await context.close();
    asked = [];
    await open('asks');
    await go(entry('one'));
    await tab.getByRole('button', { name: words.consentSettings }).waitFor();
    expect(asked).toEqual([]);
    const answer = (value: string) =>
      tab.evaluate(
        `document.documentElement.setAttribute('${CONSENT_PURPOSE_ATTRS.analytics}', '${value}'); document.dispatchEvent(new CustomEvent('${CONSENT_CHOICE_EVENT}'));`
      );
    await answer('accept');
    await shows('one');
    await answer('reject');
    await expect.poll(() => element().count()).toBe(0);
  });
});
