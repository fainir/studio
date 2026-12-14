/**
 * Find in Insert on a saved component's card (#6051), in a real browser with the Components tab and Insert both
 * mounted: the card asked for is the result Insert highlights and Enter adds, even beside another of the same name.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SavedComponent } from '@shared/api';
import type { ProjectState } from '@shared/types';
import { listThemes } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://find-in-insert.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));
const NAME = 'Museum invitation';

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { ComponentsPanel } from ${renderer('panels/ComponentsPanel')};`,
  `import { InsertPanel } from ${renderer('panels/InsertPanel')};`,
  `import { useStore } from ${renderer('store')};`,
  `import { registerPacks } from ${JSON.stringify(resolve('src/catalogue/index'))};`,
  'registerPacks(window.__packs);',
  "const snapshot = { state: window.__project, revision: 1, workspaceKey: 'w1', conflicts: [], recentExports: [], savedCopies: [], assetUsage: {}, diagnostics: [], history: { entries: [] } };",
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', snapshot, pageId: window.__project.site.homePageId, leftTab: 'components', modal: null, selection: null }));",
  'window.store = useStore;',
  'function Sidebar() {',
  '  const tab = useStore((s) => s.leftTab);',
  "  const view = (name, panel) => h('div', { className: 'side-panel-view', hidden: tab !== name, style: { display: tab === name ? 'flex' : 'none', flexDirection: 'column', width: '100%', minHeight: 0 } }, h(panel));",
  "  return h('div', { className: 'side-panel', style: { width: '320px', height: '100vh', display: 'flex' } }, view('components', ComponentsPanel), view('insert', InsertPanel));",
  '}',
  "flushSync(() => createRoot(document.getElementById('root')).render(h(Sidebar)));"
].join('\n');

/** The preload bridge: the personal library answers what the test saved, and each insert of one is recorded. */
const BRIDGE = `
  window.__inserted = [];
  window.__held = [];
  window.__applied = 0;
  const answer = (path, args) => {
    // Held, the library answers only once the test lets it, as a slow read of it would.
    if (path === 'project.savedComponents') return window.__hold ? new Promise((done) => window.__held.push(done)) : window.__saved;
    if (path === 'project.insertSavedComponent') { window.__inserted.push(args[0]); return { ok: false }; }
    if (path === 'project.apply') window.__applied++;
    return null;
  };
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => { const p = Promise.resolve(answer(path, args)); const r = () => undefined; r.then = p.then.bind(p); r.catch = p.catch.bind(p); r.finally = p.finally.bind(p); return r; }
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
        name: 'find-in-insert',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('the panels did not bundle');
  return {
    script: chunk.code,
    styles: files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n')
  };
}

const saved = (id: string, from: string): SavedComponent => ({
  id,
  digest: id.slice(-1).repeat(24),
  name: NAME,
  kind: 'managed',
  role: 'section',
  savedAt: '2026-09-02T00:00:00.000Z',
  from,
  code: false
});
const MUSEUM = saved('sc_museum0001', 'Lines & Light Museum');
const POTTERY = saved('sc_pottery002', 'Bridge Pottery');

/** A site with a component of its own under the same name, which outranks the saved ones in search. */
function withLocal(): ProjectState {
  const s = createStarterState('business', 'Acme', false);
  const home = { kind: 'page' as const, id: s.site.homePageId };
  let r = applyOperations(s, [{ type: 'node.insert', owner: home, parentId: null, componentId: 'layout.section' }]);
  r = applyOperations(r.state, [{ type: 'component.createFromNode', owner: home, nodeId: r.results[0].nodeId as string, name: NAME }]);
  return r.state;
}

describe.skipIf(!browserInstalled)('Find in Insert keeps the saved card it was asked for (#6051)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    [built, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(async () => {
    page = await (await browser.newContext({ viewport: { width: 1000, height: 900 }, reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(5_000);
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
  });
  afterEach(async () => {
    await page.context().close();
    expect(errors).toEqual([]);
  });

  const load = async (state: ProjectState, library: SavedComponent[] = [MUSEUM, POTTERY]) => {
    const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script>${BRIDGE}window.__project = ${json(state)}; window.__packs = ${json(listThemes())}; window.__saved = ${json(library)};</script><script src="/app.js"></script>`
      });
    });
    await page.goto(`${SITE}/`);
  };

  const search = () => page.getByRole('combobox', { name: 'Search items to add' });
  const activeKey = () => page.locator('.insert-result.active').getAttribute('data-key');
  /** The result the combobox names as its active one. */
  const describedKey = async () => {
    const id = await search().getAttribute('aria-activedescendant');
    return id ? page.locator(`[id="${id}"]`).getAttribute('data-key') : null;
  };
  const inserted = () => page.evaluate<string[]>('window.__inserted');
  const find = async (from: string) => {
    await page.evaluate("window.store.setState({ leftTab: 'components' })");
    await page.locator('.cmp-card', { hasText: `From ${from}` }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Find in Insert' }).click();
    await expect.poll(() => page.evaluate('document.activeElement?.getAttribute("aria-label")')).toBe('Search items to add');
  };
  const expectAimed = async (c: SavedComponent) => {
    await expect.poll(activeKey).toBe(`saved:${c.id}`);
    expect(await describedKey()).toBe(`saved:${c.id}`);
    expect(await page.locator('.insert-result[aria-selected="true"]').getAttribute('data-key')).toBe(`saved:${c.id}`);
  };

  it('highlights and adds the second of two saved components with one name', async () => {
    await load(createStarterState('business', 'Acme', false));
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    await search().press('Enter');
    await expect.poll(inserted).toEqual([POTTERY.id]);
  });

  it('moves to the other card when the search already holds that name', async () => {
    await load(createStarterState('business', 'Acme', false));
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    await find(MUSEUM.from!);
    await expectAimed(MUSEUM);
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    await search().press('Enter');
    await expect.poll(inserted).toEqual([POTTERY.id]);
  });

  it('keeps the saved card ahead of the site’s own component of the same name', async () => {
    await load(withLocal());
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    await search().press('Enter');
    await expect.poll(inserted).toEqual([POTTERY.id]);
  });

  /** Find in Insert with the library's answer to Insert held back, and the site's own component already listed. */
  const findHeld = async (state: ProjectState = withLocal()) => {
    await load(state);
    await page.locator('.cmp-card', { hasText: `From ${POTTERY.from}` }).waitFor();
    await page.evaluate('window.__hold = true');
    await find(POTTERY.from!);
    await expect.poll(() => page.evaluate('window.__held.length')).toBeGreaterThan(0);
  };
  const answerLibrary = () => page.evaluate('window.__hold = false; window.__held.forEach((done) => done(window.__saved))');

  it('highlights and adds nothing until the asked-for card is listed', async () => {
    await findHeld();
    await expect.poll(() => page.locator('.insert-result').count()).toBeGreaterThan(0);
    expect(await page.locator('.insert-result.active').count()).toBe(0);
    expect(await search().getAttribute('aria-activedescendant')).toBeNull();
    await search().press('Enter');
    expect(await inserted()).toEqual([]);
    // Nor the site's own component of the name, nor the code editor.
    expect(await page.evaluate('[window.__applied, window.store.getState().modal]')).toEqual([0, null]);
    await answerLibrary();
    await expectAimed(POTTERY);
    expect(await inserted()).toEqual([]);
    await search().press('Enter');
    await expect.poll(inserted).toEqual([POTTERY.id]);
  });

  it('leaves the highlight where the author put it when the library arrives late', async () => {
    await findHeld();
    await expect.poll(() => page.locator('.insert-result').count()).toBeGreaterThan(0);
    await search().press('ArrowDown');
    const chosen = await activeKey();
    expect(chosen).toMatch(/^c:/);
    await answerLibrary();
    await expect.poll(() => page.locator('.insert-result[data-kind="saved"]').count()).toBe(2);
    expect(await activeKey()).toBe(chosen);
  });

  it('still wants that card after an arrow press that had nothing to choose', async () => {
    await findHeld(createStarterState('business', 'Acme', false));
    expect(await page.locator('.insert-result').count()).toBe(0);
    await search().press('ArrowDown');
    await answerLibrary();
    await expectAimed(POTTERY);
  });

  it('keeps that card through showing and hiding variants', async () => {
    await load(createStarterState('business', 'Acme', false));
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    const variants = page.locator('.insert-variants');
    for (const pressed of ['true', 'false']) {
      await variants.click();
      await expect.poll(() => variants.getAttribute('aria-pressed')).toBe(pressed);
      await expectAimed(POTTERY);
    }
  });

  it('lets the card go once the author types, even back to the same name', async () => {
    await load(createStarterState('business', 'Acme', false));
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    await search().fill(`${NAME} `);
    await expect.poll(activeKey).toBe(`saved:${MUSEUM.id}`);
    await search().fill(NAME);
    await expect.poll(() => search().inputValue()).toBe(NAME);
    await expect.poll(activeKey).toBe(`saved:${MUSEUM.id}`);
  });

  it('is not offered for a saved card Insert leaves out, one that brings code outside Developer mode', async () => {
    await load(createStarterState('business', 'Acme', false), [{ ...POTTERY, code: true }]);
    await page.locator('.cmp-card', { hasText: `From ${POTTERY.from}` }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Rename/ }).waitFor();
    expect(await page.getByRole('menuitem', { name: 'Find in Insert' }).count()).toBe(0);
  });

  it('hands the highlight back to the author once they arrow', async () => {
    await load(createStarterState('business', 'Acme', false));
    await find(POTTERY.from!);
    await expectAimed(POTTERY);
    await search().press('ArrowUp');
    await expect.poll(activeKey).toBe(`saved:${MUSEUM.id}`);
    await search().press('ArrowDown');
    await expect.poll(activeKey).toBe(`saved:${POTTERY.id}`);
  });
});
