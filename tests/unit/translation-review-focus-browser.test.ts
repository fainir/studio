/**
 * "Back to review" from a version opened to compare (#6091). Focus went to the first version listed, so the next Enter
 * opened another comparison than the one just left. The real Inspector runs in Chromium, driven from the keyboard.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://translation-review-focus.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { Inspector } from ${renderer('panels/Inspector')};`,
  `import { openEditorDestination } from ${renderer('lib/open-destination')};`,
  `import { useStore } from ${renderer('store')};`,
  'const snapshot = { state: window.__project, revision: 1, workspaceKey: "w1", conflicts: [], recentExports: [], savedCopies: [], assetUsage: {}, diagnostics: [] };',
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', pageId: window.__start, snapshot }));",
  "flushSync(() => createRoot(document.getElementById('dock-panel-inspect')).render(h(Inspector)));",
  'window.__page = () => useStore.getState().pageId;',
  'window.__go = (dest) => openEditorDestination(dest);',
  // The project changing under the Inspector, as an edit would leave it.
  'window.__set = (state) => flushSync(() => useStore.setState({ snapshot: { ...snapshot, state, revision: 2 } }));'
].join('\n');

/** The preload bridge: every call answers nothing. */
const BRIDGE = `
  const any = () => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any()),
    apply: () => any()
  });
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
        name: 'translation-review-focus',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('The Inspector did not bundle');
  return {
    script: chunk.code,
    styles: files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n')
  };
}

/** About in English with Arabic (Egypt) and Canadian French versions, listed in that order. */
function threeLanguages() {
  let state = createStarterState('business', 'Test Studio', false);
  const en = Object.values(state.pages).find((p) => p.title === 'About')!.id;
  const add = (title: string, language: string) => {
    const copy = applyOperations(state, [{ type: 'page.duplicate', pageId: en, title }]);
    const id = (copy.results[0] as { pageId: string }).pageId;
    state = applyOperations(copy.state, [
      { type: 'page.update', pageId: id, route: `/${language.toLowerCase()}/about/`, language, linkTranslationTo: en }
    ]).state;
    return id;
  };
  // Each copy goes in right after the page copied, so the last added is listed first.
  const fr = add('À propos', 'fr-CA');
  const ar = add('من نحن', 'ar-EG');
  return { state, en, ar, fr };
}

/** A change to what a page says, on its own, so every other version is left to review it. */
function change(state: ProjectState, pageId: string, text: string): ProjectState {
  const node = Object.values(state.pages[pageId].nodes).find((n) => n.kind === 'instance' && typeof n.props.heading === 'string')!;
  const op: EditOperation = {
    type: 'instance.setProp',
    owner: { kind: 'page', id: pageId },
    nodeId: node.id,
    prop: 'heading',
    value: text
  };
  return applyOperations(state, [op]).state;
}

describe.skipIf(!browserInstalled)('Back to review, from a version opened to compare (#6091)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page;
  let errors: string[];
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

  beforeAll(async () => {
    [built, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  afterEach(async () => {
    await page.context().close();
    expect(errors).toEqual([]);
  });

  const open = async (state: ProjectState, start: string) => {
    page = await (await browser.newContext({ viewport: { width: 340, height: 900 } })).newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"><div id="dock-panel-inspect" class="dock-panel" style="display:flex;flex-direction:column;height:100vh"></div></div><script>${BRIDGE}window.__project = ${json(state)};window.__start = ${json(start)};</script><script src="/app.js"></script>`
      });
    });
    await page.goto(`${SITE}/`);
    await page.locator('[data-section="page-translation-review"] .insp-translation').first().waitFor();
  };

  const focused = () => page.evaluate<Record<string, string>>('({ ...document.activeElement.dataset, id: document.activeElement.id })');
  /** Waits for the comparison to hand focus to the way back, then takes it with Enter and waits for the review. */
  const goBack = async (source: string, review: string) => {
    await page.waitForFunction("document.activeElement?.hasAttribute('data-back-to-review')");
    expect(await page.evaluate('window.__page()')).toBe(source);
    await page.keyboard.press('Enter');
    await page.waitForFunction("document.activeElement?.matches('.insp-translation')");
    expect(await page.evaluate('window.__page()')).toBe(review);
  };
  /** The Language section open too, so its own row of each version is there to be focused by mistake. */
  const openLanguage = async () => {
    const head = page.locator('[data-section="page-language"] .section-head');
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  };

  it('returns to the second version opened, not the first, with its Language row left alone', async () => {
    const site = threeLanguages();
    const { en, ar, fr } = site;
    await open(change(change(site.state, ar, 'نص جديد'), fr, 'Nouveau texte'), en);
    await openLanguage();
    const rows = page.locator('[data-section="page-translation-review"] [data-translation-review]');
    await expect.poll(() => Promise.all([0, 1].map((i) => rows.nth(i).getAttribute('data-translation-review')))).toEqual([ar, fr]);
    await rows.first().focus();
    await page.keyboard.press('Tab');
    expect(await focused()).toMatchObject({ translationReview: fr });
    await page.keyboard.press('Enter');
    await goBack(fr, en);
    expect(await focused()).toMatchObject({ translationReview: fr });
  });

  it('returns to the Language row of a version opened from there', async () => {
    const site = threeLanguages();
    const { en, ar, fr } = site;
    await open(change(change(site.state, ar, 'نص جديد'), fr, 'Nouveau texte'), en);
    await openLanguage();
    await page.locator(`[data-section="page-language"] [data-translation="${fr}"]`).focus();
    await page.keyboard.press('Enter');
    await goBack(fr, en);
    expect(await focused()).toMatchObject({ translation: fr });
  });

  it('returns to the waiting row it was opened from, not the same version among the changed ones', async () => {
    const site = threeLanguages();
    const { en, fr, ar } = site;
    // Each of English and French holds a record of the other, so English lists French twice. Seeded: an edit of a page
    // catching up is not passed back, so plain edits do not get here.
    const state = change(change(site.state, ar, 'نص جديد'), fr, 'Nouveau texte');
    state.pages[fr] = { ...state.pages[fr], translationReview: { ...state.pages[fr].translationReview, [en]: 'pending' } };
    await open(state, en);
    const row = page.locator(`[data-section="page-translation-review"] [data-waiting-review="${fr}"]`);
    await row.focus();
    await page.keyboard.press('Enter');
    await goBack(fr, en);
    expect(await focused()).toMatchObject({ waitingReview: fr });
  });
  it('goes to what the review offers when the row it was opened from has gone', async () => {
    const site = threeLanguages();
    const { en, fr, ar } = site;
    const state = change(change(site.state, ar, 'نص جديد'), fr, 'Nouveau texte');
    state.pages[fr] = { ...state.pages[fr], translationReview: { ...state.pages[fr].translationReview, [en]: 'pending' } };
    await open(state, en);
    await page.locator(`[data-section="page-translation-review"] [data-waiting-review="${fr}"]`).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction("document.activeElement?.hasAttribute('data-back-to-review')");
    // French is checked against English meanwhile, so English no longer lists it as waiting.
    const checked = { ...state.pages[fr].translationReview };
    delete checked[en];
    await page.evaluate(
      `window.__set(${json({ ...state, pages: { ...state.pages, [fr]: { ...state.pages[fr], translationReview: checked } } })})`
    );
    await goBack(fr, en);
    expect(await focused()).toMatchObject({ translationReview: ar });
  });
  it('goes to a waiting version when the review lists no changed one', async () => {
    const site = threeLanguages();
    const { en } = site;
    const state = change(site.state, en, 'New words');
    await open(state, site.ar);
    await page.evaluate(`window.__go(${json({ kind: 'pageSeo', pageId: en, field: 'translationReview' })})`);
    await page.waitForFunction("document.activeElement?.matches('[data-waiting-review]')");
    expect(await focused()).toMatchObject({ waitingReview: site.ar });
  });
});
