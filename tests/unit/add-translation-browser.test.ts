/**
 * Add translation (#4164) in a real browser. In a right-to-left editor (#5925) the address typed reads left to right, its
 * leading year first, as it is typed and once the field is left, and so does the address it is saved as; the dialog
 * around it stays mirrored. The title is typed in the new version's language and direction (#5919), and the page's own
 * title keeps its order inside the dialog's words.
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
  "flushSync(() => createRoot(document.getElementById('root')).render(h(AddTranslationModal, { pageId: window.__pageId })));",
  'window.store = useStore;'
].join('\n');

/** The preload bridge: every call answers nothing; an edit is recorded and answered as made. */
const BRIDGE = `
  window.added = [];
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => {
      if (path !== 'project.apply') return any('');
      window.added.push(args[0].operations);
      return Promise.resolve({ ok: true, revision: 2, results: [{ pageId: 'pg_new' }] });
    }
  });
  window.builder = any('');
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
    { type: 'page.create', pageId: 'pg_ar', title: 'Studio اتصل بنا', route: '/2027/ar/contact/' },
    { type: 'page.update', pageId: 'pg_ar', language: 'ar-EG' }
  ]).state;
}

/** The dialog for a page (Contact unless named), in an editor reading `dir`. */
async function open(
  browser: Browser,
  built: { script: string; styles: string },
  dir: 'ltr' | 'rtl',
  pageId = 'pg_contact',
  state = site()
): Promise<Page> {
  const page = await browser.newPage();
  await page.route(`${SITE}/`, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html dir="${dir}"><head><meta charset="utf-8"><style>${built.styles}</style></head><body><div id="root"></div></body></html>`
    })
  );
  await page.goto(`${SITE}/`);
  await page.evaluate(`window.__project = ${JSON.stringify(state).replace(/</g, '\\u003c')};`);
  await page.evaluate(`window.__pageId = ${JSON.stringify(pageId)};`);
  await page.addScriptTag({ content: BRIDGE });
  await page.addScriptTag({ content: built.script });
  return page;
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

  const direction = (selector: string) => directionOf(page.locator(selector));

  it('reads the address left to right, its leading year first, before and after leaving it', async () => {
    page = await open(browser, built, 'rtl');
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
    page = await open(browser, built, 'rtl');
    await page.locator('[data-add-translation-language]').fill('es');
    const field = page.locator('[data-add-translation-route]');
    await field.fill('/2027/ar/contact/');
    const reason = page.locator('.confirm bdi', { hasText: 'already uses /2027/ar/contact/' });
    await expect.poll(() => reason.count()).toBe(1);
    // The Arabic page's title inside it keeps its own order.
    expect(await reason.textContent()).toContain('“\u2067Studio اتصل بنا\u2069”');
    expect(await directionOf(reason)).toBe('ltr');
  });
});

describe.skipIf(!browserInstalled)('the title while adding a translation (#5919)', { timeout: 60_000 }, () => {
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

  const title = () => page.locator('[data-add-translation-title]').inputValue();
  const titleRuns = async () => {
    const field = page.locator('[data-add-translation-title]');
    return { lang: await field.getAttribute('lang'), dir: await directionOf(field) };
  };
  const language = (typed: string) => page.locator('[data-add-translation-language]').fill(typed);

  it('is typed in the new language once it is known, and in the page’s own before then', async () => {
    page = await open(browser, built, 'ltr');
    expect(await titleRuns()).toEqual({ lang: 'en', dir: 'ltr' });
    await language('ar-EG');
    expect(await titleRuns()).toEqual({ lang: 'ar-EG', dir: 'rtl' });
    // Back to the page's own language, which is refused: the title is the page's again.
    await language('en');
    expect(await titleRuns()).toEqual({ lang: 'en', dir: 'ltr' });
    await language('Spanish');
    expect(await titleRuns()).toEqual({ lang: 'es', dir: 'ltr' });
  });

  it('keeps what was typed while the language changes under it', async () => {
    page = await open(browser, built, 'ltr');
    await language('ar-EG');
    await page.locator('[data-add-translation-title]').fill('مواعيد زيارة Studio 2027!');
    for (const [typed, dir] of [
      ['es', 'ltr'],
      ['ar-EG', 'rtl'],
      ['en', 'ltr']
    ]) {
      await language(typed);
      expect(await titleRuns()).toEqual({ lang: typed, dir });
      expect(await title()).toBe('مواعيد زيارة Studio 2027!');
    }
  });

  it.each([
    ['pg_ar', true, '\u2067Studio اتصل بنا\u2069 as a draft. Translate it, then publish it.'],
    ['pg_contact', false, '\u2066Contact\u2069. Translate it on the page.']
  ])('sends the title as typed and says which page in its own order (%s)', async (pageId, draft, said) => {
    page = await open(browser, built, 'ltr', pageId);
    await language('es');
    await page.locator('[data-add-translation-title]').fill('¿Abierto en 2027?');
    await page.locator('[data-add-translation-draft]').setChecked(draft);
    await page.locator('[data-add-translation-submit]').click();
    await expect
      .poll(() => page.evaluate<string[]>('window.store.getState().toasts.map((t) => t.text)'))
      .toEqual([`\u2066Added the Spanish version of ${said}\u2069`]);
    expect(await page.evaluate<unknown>('window.added')).toEqual([[expect.objectContaining({ title: '¿Abierto en 2027?' })]]);
  });

  it('isolates an Arabic page title inside the dialog’s own words, a refusal included', async () => {
    page = await open(browser, built, 'ltr', 'pg_ar');
    // The title starts with a Latin word, so only the page's own direction orders it right to left.
    for (const where of ['.modal h2 bdi bdi', '#add-translation-desc bdi bdi']) {
      expect(await directionOf(page.locator(where))).toBe('rtl');
      expect(await page.locator(where).textContent()).toBe('Studio اتصل بنا');
    }
    expect(await titleRuns()).toEqual({ lang: 'ar-EG', dir: 'rtl' });
    await language('en');
    expect(await titleRuns()).toEqual({ lang: 'en', dir: 'ltr' });
    await language('ar-EG');
    await page.locator('[data-add-translation-language]').press('Tab');
    await expect.poll(() => page.locator('.field-error').textContent()).toBe('“\u2067Studio اتصل بنا\u2069” is in Arabic (Egypt) already.');
  });

  it('orders a title by its first letter when pages running different ways share it', async () => {
    const shared = applyOperations(site(), [
      { type: 'page.create', pageId: 'pg_twin', title: 'Studio اتصل بنا', route: '/studio-en/' }
    ]).state;
    // The English page comes first in the project, whichever one the refusal is about.
    const { pg_twin, ...rest } = shared.pages;
    page = await open(browser, built, 'ltr', 'pg_ar', { ...shared, pages: { pg_twin, ...rest } });
    await language('ar-EG');
    await page.locator('[data-add-translation-language]').press('Tab');
    await expect.poll(() => page.locator('.field-error').textContent()).toBe('“\u2068Studio اتصل بنا\u2069” is in Arabic (Egypt) already.');
  });

  it('keeps an English page title left to right in a right-to-left editor, in the field and in the dialog’s words', async () => {
    page = await open(browser, built, 'rtl');
    expect(await titleRuns()).toEqual({ lang: 'en', dir: 'ltr' });
    // Each English sentence reads left to right as a whole, the title inside it in its own order.
    for (const where of ['.modal h2 > bdi', '#add-translation-desc > bdi']) {
      expect(await directionOf(page.locator(where))).toBe('ltr');
      expect(await directionOf(page.locator(`${where} > bdi`))).toBe('ltr');
      expect(await page.locator(`${where} > bdi`).textContent()).toBe('Contact');
    }
    await language('es');
    expect(await titleRuns()).toEqual({ lang: 'es', dir: 'ltr' });
  });
});
