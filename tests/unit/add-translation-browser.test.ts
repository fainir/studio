/**
 * Add translation's Address (#4164), in a real browser, in a right-to-left editor (#5925): the address typed reads left
 * to right, its leading year first, as it is typed and once the field is left, and so does the address it is saved as;
 * the dialog around it stays mirrored.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
// Imported only so a change to the dialog reaches this test through the import graph; the dialog itself is bundled below.
import '../../src/renderer/src/panels/AddTranslationModal.tsx?raw';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://add-translation.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

/** The way an element's text runs, as the browser works it out (the tests are type-checked without the DOM's types). */
type Styles = { getComputedStyle: (el: unknown) => { direction: string } };
const directionOf = (el: Locator) => el.evaluate((e) => (globalThis as unknown as Styles).getComputedStyle(e).direction);

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { AddTranslationModal } from ${renderer('panels/AddTranslationModal')};`,
  `import { useStore } from ${renderer('store')};`,
  'const state = window.__project;',
  "flushSync(() => useStore.setState({ screen: 'editor', snapshot: { state, revision: 1, workspaceKey: 'w1', conflicts: [], recentExports: [], diagnostics: [] } }));",
  "flushSync(() => createRoot(document.getElementById('root')).render(h(AddTranslationModal, { pageId: 'pg_contact' })));"
].join('\n');

/** The preload bridge: every call answers nothing. */
const BRIDGE = `
  const any = () => new Proxy(function () {}, { get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any()), apply: () => any() });
  window.builder = any();
`;

async function bundle(): Promise<{ script: string; styles: string }> {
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
        name: 'add-translation',
        enforce: 'pre',
        resolveId: (id) => (id === '\0entry' ? id : null),
        load: (id) => (id === '\0entry' ? ENTRY : null)
      }
    ],
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } }
    }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const files = (Array.isArray(out) ? out[0] : out).output;
  const chunk = files.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Add translation did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  return { script: chunk.code, styles };
}

/** A site with Contact. */
function site(): ProjectState {
  const start = createStarterState('blank', 'Journal', false);
  return applyOperations(start, [
    { type: 'page.create', pageId: 'pg_contact', title: 'Contact', route: '/contact/' },
    // A page with an Arabic title, whose address a translation can't take.
    { type: 'page.create', pageId: 'pg_ar', title: 'اتصل بنا', route: '/2027/ar/contact/' }
  ]).state;
}

describe.skipIf(!browserInstalled)('Add translation in a right-to-left editor (#5925)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page;

  beforeAll(async () => {
    built = await bundle();
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });
  afterEach(async () => {
    await page?.close();
  });

  async function open(): Promise<Page> {
    page = await browser.newPage();
    await page.route(`${SITE}/`, (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>${built.styles}</style></head><body><div id="root"></div></body></html>`
      })
    );
    await page.goto(`${SITE}/`);
    await page.evaluate(`window.__project = ${JSON.stringify(site()).replace(/</g, '\\u003c')};`);
    await page.addScriptTag({ content: BRIDGE });
    await page.addScriptTag({ content: built.script });
    return page;
  }

  const direction = (selector: string) => directionOf(page.locator(selector));

  it('reads the address left to right, its leading year first, before and after leaving it', async () => {
    await open();
    const field = page.locator('[data-add-translation-route]');
    await page.locator('[data-add-translation-language]').fill('es');
    await field.waitFor();
    // Typed without its last slash, so the dialog also says the address it is saved as.
    await field.fill('/2027/madrid/horario');
    expect(await direction('.confirm')).toBe('rtl');
    expect(await direction('[data-add-translation-route]')).toBe('ltr');
    const saved = page.locator('.confirm bdi', { hasText: '/2027/madrid/horario/' });
    await expect.poll(() => saved.count()).toBe(1);
    expect(await directionOf(saved)).toBe('ltr');
    await field.press('Tab');
    expect(await field.inputValue()).toBe('/2027/madrid/horario');
    expect(await direction('[data-add-translation-route]')).toBe('ltr');
  });

  it('reads why an address is refused left to right, though it starts with an Arabic page title', async () => {
    await open();
    await page.locator('[data-add-translation-language]').fill('es');
    const field = page.locator('[data-add-translation-route]');
    await field.fill('/2027/ar/contact/');
    const reason = page.locator('.confirm bdi', { hasText: 'already uses /2027/ar/contact/' });
    await expect.poll(() => reason.count()).toBe(1);
    expect(await directionOf(reason)).toBe('ltr');
  });
});
