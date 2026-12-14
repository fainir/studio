/**
 * A link in a post to a page the project no longer has (#5934): the link dialog keeps it a page link, says the page is
 * missing and offers another page or removal, and nothing but that choice changes the stored reference. The real writer
 * and store run in a real browser, over a stand-in for the preload bridge that keeps the edits it is sent.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { run } from './fixtures/seo-site';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://post-missing-link.test';
const src = (path: string) => JSON.stringify(resolve('src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { PostWriter } from ${src('renderer/src/panels/PostWriter')};`,
  `import { useStore } from ${src('renderer/src/store')};`,
  'window.mount = (state) => {',
  '  flushSync(() => useStore.setState({',
  "    screen: 'editor', snapshot: { workspaceKey: 'w', dir: '/project', state, assetUsage: {}, missingAssets: [], revision: 1, history: { canUndo: false, canRedo: false, entries: [] }, readOnly: null }, pageId: state.site.homePageId,",
  "    leftTab: 'posts', post: { collectionId: 'posts', entryId: 'en_guide' }, postView: 'write'",
  '  }));',
  "  flushSync(() => createRoot(document.getElementById('root')).render(h('div', { id: 'writer' }, h(PostWriter, { hidden: false }))));",
  '};'
].join('\n');

/** The preload bridge: every edit is taken, and kept. */
const BRIDGE = `
  window.applied = [];
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => (path === 'project.apply' ? (window.applied.push(args), Promise.resolve({ ok: true })) : path === 'on' ? () => {} : Promise.resolve(undefined))
  });
  window.builder = any('');
  const text = () => document.querySelector('#writer .post-body');
  window.t = {
    // The caret in the text node that reads words.
    select: (words, at) => {
      text().focus();
      const walker = document.createTreeWalker(text(), NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue === words) return getSelection().collapse(n, at);
      throw new Error('No text ' + words);
    }
  };
`;

async function bundle(): Promise<string> {
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: Object.fromEntries(
        ['shared', 'engine', 'generator', 'pipeline', 'catalogue', 'agent', 'runtime'].map((n) => [`@${n}`, resolve('src', n)])
      )
    },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'post-missing-link',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The writer did not bundle');
  return chunk.code;
}

const GONE = 'pg_0eyzw0ef';

function site(): ProjectState {
  const state = run(
    createStarterState('blank', 'Port Guide', false),
    { type: 'collection.create', collectionId: 'posts' },
    {
      type: 'entry.create',
      collectionId: 'posts',
      entryId: 'en_guide',
      title: 'Visiting the port',
      publishedAt: '2027-03-02',
      draft: false,
      body: [{ type: 'p', spans: [{ text: 'Buns are back.' }] }]
    }
  );
  // As a carried post holds it (#5933): a reference no edit would make, left in the document.
  state.collections.posts.entries.en_guide.body = [
    {
      type: 'p',
      spans: [
        { text: 'Place an ' },
        { text: 'advance order', link: { type: 'page', target: GONE } },
        { text: ' or ask about ' },
        { text: 'the menu', link: { type: 'page', target: GONE, anchor: 'menu' } },
        { text: '.' }
      ]
    },
    { type: 'p', spans: [{ text: 'See you soon' }] }
  ];
  return state;
}

describe.skipIf(!browserInstalled)('a link to a missing page in the post writer (#5934)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];
  const start = site();
  const home = start.site.homePageId;

  const select = (words: string, at: number) =>
    page.evaluate(([w, a]) => (globalThis as unknown as { t: { select(w: string, a: number): void } }).t.select(w, a), [
      words,
      at
    ] as const);
  const dialog = () => page.getByRole('dialog');
  const open = async (words = 'advance order') => {
    await select(words, 3);
    await page.locator('#writer [data-tool="link"]').click();
    await dialog().waitFor();
  };
  const button = (name: string) => dialog().getByRole('button', { name, exact: true });
  /** The edits the writer last sent to be saved. */
  const saved = () => page.evaluate(() => JSON.stringify((globalThis as unknown as { applied: unknown[] }).applied.at(-1) ?? null));
  const uses = async (part: string) => (await saved()).split(part).length - 1;
  const typeElsewhere = async () => {
    await select('See you soon', 12);
    await page.keyboard.type(', friends');
    await expect.poll(() => uses('friends')).toBe(1);
  };

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    context.setDefaultTimeout(5_000);
    page = await context.newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${BRIDGE}</script><script src="/app.js"></script>`
          })
    );
    await page.goto(`${SITE}/`);
    await page.evaluate((state) => (globalThis as unknown as { mount(s: unknown): void }).mount(state), start as unknown);
    await page.locator('#writer .post-body p').first().waitFor();
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  it('opens as a page link whose page is missing, and never shows its ID', async () => {
    await open();
    expect(await dialog().getByRole('radio', { name: 'Page', exact: true }).getAttribute('aria-checked')).toBe('true');
    const pages = dialog().getByRole('combobox', { name: 'Page' });
    expect(await pages.locator('option:checked').textContent()).toBe('Missing page');
    expect(await pages.getAttribute('aria-invalid')).toBe('true');
    expect(await dialog().textContent()).toContain('no longer exists. Choose another page, or remove the link.');
    expect(await dialog().textContent()).not.toContain(GONE);
    expect(await button('Remove link').isEnabled()).toBe(true);
  });

  it('asks for a page when updated without one, and Cancel leaves the reference as it was', async () => {
    await open();
    await button('Update link').click();
    // Still open, at the field that says why.
    await expect.poll(() => dialog().locator('select:focus').count()).toBe(1);
    await button('Cancel').click();
    expect(await saved()).toBe('null');
    await typeElsewhere();
    expect(await uses(GONE)).toBe(2);
    expect(await uses('"anchor":"menu"')).toBe(1);
  });

  it('keeps the missing reference when the linked words’ own paragraph is edited', async () => {
    await select('Place an ', 0);
    await page.keyboard.type('Now: ');
    await expect.poll(() => uses('Now: ')).toBe(1);
    expect(await uses(GONE)).toBe(2);
    expect(await uses('"anchor":"menu"')).toBe(1);
  });

  it('points the link at the page chosen instead', async () => {
    await open();
    await dialog().getByRole('combobox', { name: 'Page' }).selectOption(home);
    await button('Update link').click();
    await expect.poll(() => uses(home)).toBeGreaterThan(0);
    expect(await uses(GONE)).toBe(1);
  });

  it('takes the link off', async () => {
    await open();
    await button('Remove link').click();
    await expect.poll(() => uses('advance order')).toBeGreaterThan(0);
    expect(await uses(GONE)).toBe(1);
    expect(await page.locator('#writer .post-body a').allTextContents()).toEqual(['the menu']);
  });
});
