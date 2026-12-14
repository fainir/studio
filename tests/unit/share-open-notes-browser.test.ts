/**
 * A project's notes are read by everyone admitted to its next live session (#5824): Share says so above Start live
 * session, with a way to the notes, and says nothing when it has none. The real Share and Notes controls and the app's
 * own styles run in a real browser.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://share-open-notes.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));
const MISMATCH =
  'The live session relay runs an older version of live sessions than this copy of SiteOrigin Studio. Try again later, once the relay has been updated.';

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h, Fragment } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { ShareControl } from ${renderer('panels/SharePopover')};`,
  `import { NotesControl } from ${renderer('panels/NotesPopover')};`,
  `import { useStore } from ${renderer('store')};`,
  `import { followNotes } from ${renderer('lib/notes-feed')};`,
  'window.__store = useStore;',
  'const state = window.__project;',
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', leftTab: 'layers', pageId: state.site.homePageId, live: { phase: 'idle', lastError: null }, liveClock: null, shareOpen: true, snapshot: { state, revision: 1, workspaceKey: 'w1', conflicts: [], recentExports: [], diagnostics: [], history: { canUndo: false, canRedo: false } }, selection: null }));",
  "flushSync(() => createRoot(document.getElementById('root')).render(h(Fragment, null, h(NotesControl), h(ShareControl))));",
  'followNotes();'
].join('\n');

/** The preload bridge: every call answers nothing, but a read of the notes, which answers what the test has kept. */
const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: () => any('')
  });
  window.__notes = null;
  const base = any('');
  const notes = { list: () => Promise.resolve(window.__notes) };
  window.builder = new Proxy({}, { get: (_, key) => (key === 'notes' ? notes : key === 'platform' ? 'darwin' : base[key]) });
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
        name: 'share-open-notes',
        enforce: 'pre',
        resolveId: (id) => (id === '\0entry' ? id : null),
        load: (id) => (id === '\0entry' ? ENTRY : null)
      }
    ],
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: '\0entry',
        output: { format: 'iife', codeSplitting: false }
      }
    }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const files = (Array.isArray(out) ? out[0] : out).output;
  const chunk = files.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Share did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  return { script: chunk.code, styles };
}

describe.skipIf(!browserInstalled)('the notes a new live session starts with (#5824)', { timeout: 120_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page | null = null;
  let errors: string[] = [];
  const project = createStarterState('business', 'Test Studio', false);
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

  beforeAll(async () => {
    built = await bundle();
    browser = await chromium.launch({ headless: true });
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  afterEach(async () => {
    await page?.context().close();
    page = null;
    expect(errors).toEqual([]);
  });

  const open = async (): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, reducedMotion: 'reduce' });
    const p = await context.newPage();
    page = p;
    errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script>${BRIDGE}window.__project = ${json(project)};</script><script src="/app.js"></script></body>`
      });
    });
    await p.goto(`${SITE}/`);
    await p.locator('.share-popover').waitFor();
    return p;
  };
  // A page other than the one in view: the whole project's notes go into a session, wherever they are.
  const elsewhere = Object.keys(project.pages).find((id) => id !== project.site.homePageId)!;
  const note = (n: number, resolved = false) => ({
    id: `n${n}`,
    pageId: elsewhere,
    target: null,
    text: `Note ${n}`,
    authorName: 'Robin',
    authorRole: 'viewer',
    createdAt: Date.parse('2026-12-01T10:00:00.000Z'),
    resolved
  });
  const setNotes = (p: Page, notes: unknown[], opening = 'w1') =>
    p.evaluate(`window.__store.setState({ notes: ${json({ notes, guestNotes: true, opening })} })`);
  const start = (p: Page) => p.getByRole('button', { name: 'Start live session' });
  const block = (p: Page) => p.locator('.share-popover .share-notes');

  it('says nothing for a project with no notes', async () => {
    const p = await open();
    await start(p).waitFor();
    expect(await block(p).count()).toBe(0);
    await setNotes(p, []);
    expect(await block(p).count()).toBe(0);
    // Another project's notes, still held as this one opens.
    await setNotes(p, [note(1)], 'w0');
    expect(await block(p).count()).toBe(0);
    expect(await start(p).getAttribute('aria-describedby')).toBeNull();
    // Nothing at all between the session's length and Start, a count of zero included.
    expect(await p.evaluate(`document.querySelector('.share-popover .share-start').previousElementSibling.className`)).toBe('share-field');
  });

  const described = async (p: Page) => p.locator(`[id="${await start(p).getAttribute('aria-describedby')}"]`).innerText();
  const WHO = 'Everyone you admit can read the project’s notes, resolved ones too, and see who wrote them.';
  const LATER = 'Once the session starts, you can turn off Allow guest notes to stop guests adding new ones.';

  it('counts the open notes above Start, and describes Start with what guests get', async () => {
    const p = await open();
    await setNotes(p, [note(1)]);
    await expect.poll(() => block(p).locator('strong').innerText()).toBe('1 open note carries into this session.');
    await setNotes(p, [note(1), note(2), note(3, true)]);
    await expect.poll(() => block(p).locator('strong').innerText()).toBe('2 open notes carry into this session.');
    expect(await described(p)).toBe(`2 open notes carry into this session. ${WHO} Delete a note to keep it from them. ${LATER}`);
    expect(await p.locator('.share-popover .share-notes ~ .share-start').count()).toBe(1);
  });

  it('still says so once the last open note is resolved, as guests read those too', async () => {
    const p = await open();
    await setNotes(p, [note(1), note(2, true)]);
    await expect.poll(() => block(p).locator('strong').innerText()).toBe('1 open note carries into this session.');
    await setNotes(p, [note(1, true), note(2, true)]);
    await expect.poll(() => block(p).locator('strong').innerText()).toBe('2 resolved notes carry into this session.');
    expect(await described(p)).toContain(WHO);
    expect(await p.getByRole('button', { name: 'Review notes' }).isVisible()).toBe(true);
    await setNotes(p, [note(1, true)]);
    await expect.poll(() => block(p).locator('strong').innerText()).toBe('1 resolved note carries into this session.');
  });

  it('offers no deleting in a project open read-only', async () => {
    const p = await open();
    await setNotes(p, [note(1)]);
    await p.evaluate(`window.__store.setState((s) => ({ snapshot: { ...s.snapshot, readOnly: { reason: 'Open elsewhere.' } } }))`);
    await expect.poll(() => described(p)).toContain('This project is open read-only, so none can be deleted here.');
    expect(await described(p)).not.toContain('Delete a note');
  });

  it('reads the notes again as Share opens, so a read that answered nothing is not the last word', async () => {
    const p = await open();
    await p.evaluate(`window.__store.setState({ shareOpen: false })`);
    await p.locator('.share-popover').waitFor({ state: 'detached' });
    await p.evaluate(`window.__notes = ${json({ notes: [note(1)], guestNotes: true })}; window.__store.setState({ shareOpen: true })`);
    await expect.poll(() => block(p).locator('strong').innerText()).toBe('1 open note carries into this session.');
  });

  it('opens Notes at the notes from Review notes, in place of Share', async () => {
    const p = await open();
    await setNotes(p, [note(1)]);
    await p.getByRole('button', { name: 'Review notes' }).click();
    await p.locator('.share-popover.live-share').waitFor({ state: 'detached' });
    const dialog = p.getByRole('dialog', { name: 'Notes & tasks' });
    await dialog.waitFor();
    await expect.poll(() => p.evaluate(`!!document.activeElement?.closest('[data-notes-part]')`)).toBe(true);
    await dialog.getByText('Note 1').waitFor();
  });
});
