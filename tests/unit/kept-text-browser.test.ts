/**
 * Text kept from a live session (#1462) never lies over the next project's document (#5831), in the real editor with its
 * own styles at the smallest window: on Welcome its cards show with the notices; in the editor the status bar counts it,
 * and the line being written at the writer's foot is clear, in Focus writing too. Its cards show when asked for, by
 * pointer or keyboard, and go as the author writes on; only Discard discards any of it.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RichText } from '@shared/types';
import { listThemes } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { run } from './fixtures/seo-site';
// Imported only so a change to these reaches this test through the import graph (test:changed runs the tests a branch's
// changes reach). The page bundles the editor for the browser below.
import '../../src/renderer/src/components/ui.tsx?raw';
import '../../src/renderer/src/panels/KeptTextStatus.tsx?raw';
import '../../src/renderer/src/panels/StatusBar.tsx?raw';
import '../../src/renderer/src/panels/StatusBar.css?raw';
import '../../src/renderer/src/lib/pane-cycle.ts?raw';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://kept-text.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h, Fragment } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { Editor } from ${renderer('Editor')};`,
  `import { Toasts } from ${renderer('components/ui')};`,
  `import { keepUnsent, setState, toast, useStore } from ${renderer('store')};`,
  `import { registerPacks } from ${JSON.stringify(resolve('src/catalogue/index'))};`,
  'registerPacks(window.__packs);',
  'window.__store = useStore;',
  'window.__set = setState;',
  'window.__toast = toast;',
  'const state = window.__project;',
  'flushSync(() => useStore.setState({',
  "  screen: 'welcome', mode: 'edit', pageId: state.site.homePageId, selection: null, rightTab: 'inspect', dockOpen: false, aiOpen: false,",
  "  workspace: 'posts', leftTab: 'posts', post: { collectionId: 'posts', entryId: 'en_one' }, postView: 'write', contentCollection: 'posts',",
  "  settings: { ai: { provider: 'local', models: { local: 'test-model' }, local: { baseURL: 'http://127.0.0.1:9/v1', allowRemote: false, toolMode: 'native', contextWindow: null, modelsByServer: {} }, sendOnEnter: true }, developerMode: false }, providers: [], conversation: { id: 'c_1', title: 'New', createdAt: '2026-12-01T00:00:00.000Z', messages: [] },",
  "  snapshot: { state, revision: 1, workspaceKey: 'w1', dir: '/project', conflicts: [], recentExports: [], diagnostics: [], recoveryNotes: [], missingAssets: [], history: { canUndo: false, canRedo: false, entries: [] }, readOnly: null }",
  '}));',
  // Kept on Welcome, before the editor opens, as an ending that goes back there leaves it.
  "const KEPT = ['Open Saturdays 9 till 1', 'Bring your spare radio valves', 'Repairs while you wait'];",
  "window.__keep = (n, why = 'The host ended the live session.') => flushSync(() => keepUnsent(KEPT.slice(0, n).map((text) => ({ label: 'Edit Heading on Home', text })), why, 'Riverside Radio'));",
  // As App draws them: the screen, then the notices outside it. The notices alone stand for Welcome.
  'function App() {',
  '  const screen = useStore((s) => s.screen);',
  "  return h(Fragment, null, screen === 'editor' ? h(Editor) : h('button', { autoFocus: true }, 'Welcome'), h(Toasts));",
  '}',
  "flushSync(() => createRoot(document.getElementById('root')).render(h(App)));"
].join('\n');

/** The preload bridge, on macOS: every call answers nothing, whether its answer is awaited or used at once. */
const BRIDGE = `
  const any = (called) => new Proxy(function () {}, {
    get: (_, key) => (key === 'platform' ? 'darwin' : key === 'info' ? () => Promise.resolve({ dev: false }) : key === 'then' ? (called ? (ok, fail) => Promise.resolve(undefined).then(ok, fail) : undefined) : typeof key === 'symbol' ? undefined : any(false)),
    apply: () => any(true)
  });
  window.builder = any(false);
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
        name: 'kept-text',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('the editor did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  return { script: chunk.code, styles };
}

const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
/** A long article, so the line written at its end is at the writer's foot. */
const body: RichText = Array.from({ length: 30 }, (_, i) => ({
  type: 'p',
  spans: [{ text: `Paragraph ${i + 1} of the spring open studio article, long enough to wrap at the writer’s measure.` }]
}));

describe.skipIf(!browserInstalled)('text kept from a live session, over the next project (#5831)', { timeout: 120_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page;
  let errors: string[] = [];
  const project = run(
    createStarterState('business', 'Riverside Studio', false),
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'entry.create', collectionId: 'posts', entryId: 'en_one', title: 'Spring open studio', publishedAt: '2027-03-02', body }
  );
  const packs = json(listThemes());

  beforeAll(async () => {
    [built, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(async () => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 }, reducedMotion: 'reduce' });
    page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      if (path !== '/') return route.fulfill({ status: 404, body: '' });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body style="height:100vh;margin:0"><div id="root" style="height:100%"></div><script>${BRIDGE}window.__project = ${json(project)}; window.__packs = ${packs};</script><script src="/app.js"></script>`
      });
    });
    await page.goto(`${SITE}/`);
    await page.getByRole('button', { name: 'Welcome' }).waitFor();
  });
  afterEach(async () => {
    await page.context().close();
    // The editor's own errors only: the bridge stand-in answers every call with nothing a caller can use.
    expect(
      errors.filter((e) => !/is not a function|Cannot read properties of undefined|convert object to primitive|is not iterable/i.test(e))
    ).toEqual([]);
    errors = [];
  });

  /** Runs `body` in the page: the tests are type-checked without the DOM's types, so the page's code is a string. */
  const inPage = <T>(body: string) => page.evaluate<T>(`(async () => { ${body} })()`);
  const keep = (n: number, why?: string) => inPage<void>(`window.__keep(${n}${why ? `, ${JSON.stringify(why)}` : ''});`);
  const openEditor = async () => {
    await inPage<void>(`window.__set({ screen: 'editor' });`);
    await page.locator('.post-writer-holder .post-body').waitFor();
  };
  const cards = () => page.locator('.toasts .toast.unsent');
  const button = () => page.locator('.status-bar .kept-text');
  /** Writes a new last line, the writer's caret at its end. */
  const writeLast = async (text: string) => {
    await page.locator('.post-writer-holder .post-body p').last().click();
    await inPage<void>(
      `getSelection().selectAllChildren([...document.querySelectorAll('.post-body p')].at(-1)); getSelection().collapseToEnd();`
    );
    await page.keyboard.press('Enter');
    await page.keyboard.type(text);
  };
  /**
   * Scrolls the writer so the caret's line is where the notices' cards stand, just above the status bar, and says what is
   * drawn on top there.
   */
  const atCaret = () =>
    inPage<string>(`
      const line = [...document.querySelectorAll('.post-body p')].at(-1);
      const scroller = document.querySelector('.post-writer-holder .post-scroll');
      scroller.scrollTop += line.getBoundingClientRect().top - (innerHeight - 110);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const range = document.createRange();
      range.selectNodeContents(line);
      const box = range.getBoundingClientRect();
      if (box.bottom > innerHeight - 40 || box.top < innerHeight - 260) return 'the line is not at the foot: ' + box.top;
      const top = document.elementFromPoint(box.right - 2, box.top + box.height / 2);
      return top?.closest('.toast') ? 'a notice' : top?.closest('.post-body') ? 'the writer' : String(top?.className);`);
  const focused = () =>
    inPage<string>(`
      const a = document.activeElement;
      return a.closest('.toast') ? 'card: ' + a.textContent : a.closest('.post-body') ? 'writer' : a.closest('.kept-text') ? 'kept text' : a.tagName;`);
  const keptTexts = () => inPage<number>(`return window.__store.getState().unsentTexts.length;`);
  const said = () =>
    page
      .locator('.toasts > [role="status"].sr-only')
      .allTextContents()
      .then((t) => t.join(' '));

  it.each([1, 3])('leaves the line being written clear with %i kept, in Focus writing too, and keeps all of it', async (n) => {
    await keep(n);
    expect(await cards().count()).toBe(n);
    await openEditor();
    await expect.poll(() => cards().count()).toBe(0);
    expect((await button().textContent())?.trim()).toBe(n === 1 ? '1 kept text' : `${n} kept texts`);
    await expect.poll(said).toContain('under Kept text in the status bar');

    await writeLast('We left at dusk.');
    expect(await atCaret()).toBe('the writer');
    await page.locator('.post-bar').getByRole('button', { name: 'Focus writing', exact: true }).click();
    await page.locator('.workspace.focus-writing').waitFor();
    expect(await atCaret()).toBe('the writer');
    expect(await button().isVisible()).toBe(true);

    // Another project, then Welcome again: still all there, and on its cards where no line is being written.
    await inPage<void>(`window.__set({ snapshot: { ...window.__store.getState().snapshot, workspaceKey: 'w2' } });`);
    expect(await cards().count()).toBe(0);
    await inPage<void>(`window.__set({ screen: 'welcome' });`);
    await expect.poll(() => cards().count()).toBe(n);
    expect(await cards().locator('.held-text').allTextContents()).toEqual(
      ['Open Saturdays 9 till 1', 'Bring your spare radio valves', 'Repairs while you wait'].slice(0, n)
    );
    await expect.poll(said).not.toContain('status bar');
  });

  it('shows the cards from the status bar, and puts them away as the author writes on', async () => {
    await keep(2);
    await openEditor();
    await writeLast('We left');
    await button().click();
    expect(await cards().count()).toBe(2);
    expect(await button().getAttribute('aria-expanded')).toBe('true');
    expect(await focused()).toBe('card: Copy text');
    // Asked for, they do lie over the line: what the checks of it above would say if they still came by themselves.
    expect(await atCaret()).toBe('a notice');
    // The button again: the caret is back where it was.
    await button().click();
    await expect.poll(() => cards().count()).toBe(0);
    expect(await focused()).toBe('writer');
    await page.keyboard.type(' at dusk.');
    expect(await page.locator('.post-body p').last().textContent()).toBe('We left at dusk.');

    // A press in the writer, with the cards open over it.
    await button().click();
    expect(await cards().count()).toBe(2);
    await page.locator('.post-writer-holder .post-title-input').focus();
    await expect.poll(() => cards().count()).toBe(0);
    await button().click();
    // On something that takes no focus: the press alone puts them away.
    await page.locator('.status-bar .preview-status').click();
    await expect.poll(() => cards().count()).toBe(0);
    // In a page's frame, whose presses are its own.
    await inPage<void>(`
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;top:0;left:0;width:60px;height:40px;z-index:9999';
      document.body.append(f);`);
    await button().click();
    expect(await cards().count()).toBe(2);
    await page.mouse.click(30, 20);
    await expect.poll(() => cards().count()).toBe(0);
    expect(await keptTexts()).toBe(2);
  });

  it('puts open cards away with focus kept as the project changes, and leaves them standing as the editor goes', async () => {
    await keep(2);
    await openEditor();
    await writeLast('We left');
    await button().click();
    await inPage<void>(`window.__set({ snapshot: { ...window.__store.getState().snapshot, workspaceKey: 'w2' } });`);
    await expect.poll(() => cards().count()).toBe(0);
    expect(await focused()).toBe('writer');

    // The screen that follows takes focus as it draws, as a failed screen's heading does: with no status bar to count
    // them, the cards stay.
    await button().click();
    await inPage<void>(`window.__set({ screen: 'welcome' });`);
    await page.getByRole('button', { name: 'Welcome' }).focus();
    await page.mouse.click(5, 300);
    expect(await cards().count()).toBe(2);
  });

  it('keeps open cards under a dialog, and Escape for the dialog first, then for them from any notice beside them', async () => {
    await keep(1);
    await openEditor();
    await writeLast('We left');
    await button().click();
    await inPage<void>(`window.__set({ modal: { kind: 'cmdk' } });`);
    await page.getByRole('dialog').waitFor();
    expect(await cards().count()).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0);
    expect(await cards().count()).toBe(1);

    await inPage<void>(`window.__toast('That image could not be read.', 'error');`);
    await page.locator('.toast-dismiss').last().focus();
    expect(await cards().count()).toBe(1);
    // The first Escape is the Dismiss button's own tooltip's.
    await page.locator('[role="tooltip"]').first().waitFor({ state: 'attached' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect.poll(() => cards().count()).toBe(0);
    // The writer behind them, which Escape would have closed, still shows.
    expect(await page.locator('.post-writer-holder .post-body').isVisible()).toBe(true);

    // From the title by way of that notice: focus goes back to the title, not to the body it went back to last time.
    await page.locator('.post-writer-holder .post-title-input').focus();
    await page.locator('.toast-dismiss').last().focus();
    await button().click();
    expect(await focused()).toBe('card: Copy text');
    await button().click();
    expect(await inPage<boolean>(`return document.activeElement.matches('.post-title-input');`)).toBe(true);
  });

  it('is reached, put away and discarded from the keyboard, without leaving Focus writing or losing the caret', async () => {
    await keep(2);
    await openEditor();
    await page.locator('.post-bar').getByRole('button', { name: 'Focus writing', exact: true }).click();
    await writeLast('We left');
    const toKeptText = async () => {
      for (let i = 0; i < 8 && (await focused()) !== 'kept text'; i++) await page.keyboard.press('F6');
      expect(await focused()).toBe('kept text');
    };
    await toKeptText();
    expect(await cards().count()).toBe(0);
    await page.keyboard.press('Enter');
    expect(await focused()).toBe('card: Copy text');
    await page.keyboard.press('Escape');
    await expect.poll(() => cards().count()).toBe(0);
    expect(await page.locator('.workspace.focus-writing').count()).toBe(1);
    expect(await focused()).toBe('writer');
    await page.keyboard.type(' at dusk');
    expect(await page.locator('.post-body p').last().textContent()).toBe('We left at dusk');

    await toKeptText();
    await page.keyboard.press('Enter');
    for (const left of [1, 0]) {
      await page.keyboard.press('Tab');
      expect(await focused()).toBe('card: Discard');
      await page.keyboard.press('Enter');
      await expect.poll(keptTexts).toBe(left);
      if (left) expect(await focused()).toBe('card: Copy text');
    }
    expect(await button().count()).toBe(0);
    expect(await focused()).toBe('writer');
    await page.keyboard.type('.');
    expect(await page.locator('.post-body p').last().textContent()).toBe('We left at dusk.');
    // Kept next in the same editor: counted, its card put away as the first ones were.
    await keep(1);
    expect(await button().count()).toBe(1);
    expect(await cards().count()).toBe(0);
  });

  it('counts text kept once the editor is open, without covering the line being written', async () => {
    await openEditor();
    expect(await button().count()).toBe(0);
    await writeLast('We left at dusk.');
    await keep(1, 'The host let you edit, so this note wasn’t sent.');
    expect((await button().textContent())?.trim()).toBe('1 kept text');
    expect(await cards().count()).toBe(0);
    expect(await atCaret()).toBe('the writer');
    expect(await focused()).toBe('writer');
    await expect
      .poll(said)
      .toContain(
        'The host let you edit, so this note wasn’t sent. Something you typed is kept to copy, under Kept text in the status bar.'
      );
  });
});
