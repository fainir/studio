/**
 * A post's Publish at field (#5718), in a real browser over a stand-in for main that applies each batch as the project
 * does: a date typed only in part reads as '' to the browser and must keep the saved schedule, with the problem said at
 * the field, while clearing it on purpose still unschedules the post.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://post-publish-at.test';
const src = (path: string) => JSON.stringify(resolve('src', path));

const ENTRY = [
  "import { createElement as h, useState } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { applyOperations } from ${src('pipeline/apply')};`,
  `import { PostWriter } from ${src('renderer/src/panels/PostWriter')};`,
  `import { PostInspectorHost } from ${src('renderer/src/lib/post-inspector')};`,
  `import { AuthorsManager } from ${src('renderer/src/panels/AuthorsManager')};`,
  `import { useStore } from ${src('renderer/src/store')};`,
  'function Editor() {',
  '  const [authors, setAuthors] = useState(false);',
  '  window.openAuthors = () => flushSync(() => setAuthors(true));',
  '  return h("div", null, h("div", { id: "writer" }, h(PostWriter, { hidden: false }), h(PostInspectorHost)), authors && h(AuthorsManager, { onClose: () => setAuthors(false) }));',
  '}',
  // Main as the editor meets it: each batch applied as the project applies it, or refused with the project's words.
  'const main = { state: null, revision: 1, sent: [] };',
  'window.mainApply = (batch) => {',
  '  main.sent.push(batch);',
  "  if (batch.expectedRevision !== undefined && batch.expectedRevision !== main.revision) return Promise.resolve({ ok: false, revision: main.revision, error: { code: 'STALE_REVISION', message: 'stale', recoverable: true } });",
  '  let next;',
  "  try { next = applyOperations(main.state, batch.operations).state; } catch (e) { return Promise.resolve({ ok: false, revision: main.revision, error: { code: 'REFUSED', message: e.message } }); }",
  '  main.state = next;',
  '  main.revision++;',
  '  const revision = main.revision;',
  '  setTimeout(() => flushSync(() => { const s = useStore.getState().snapshot; useStore.setState({ snapshot: { ...s, state: next, revision } }); }), 0);',
  '  return Promise.resolve({ ok: true, revision, results: batch.operations.map(() => ({})) });',
  '};',
  'window.mount = (state) => {',
  '  main.state = state;',
  '  flushSync(() => useStore.setState({',
  "    screen: 'editor', snapshot: { workspaceKey: 'w', dir: '/project', state, assetUsage: {}, missingAssets: [], revision: 1, history: { canUndo: false, canRedo: false, entries: [] }, readOnly: null }, pageId: state.site.homePageId,",
  "    leftTab: 'posts', post: { collectionId: 'posts', entryId: 'en_spring' }, postView: 'write'",
  '  }));',
  "  flushSync(() => createRoot(document.getElementById('root')).render(h(Editor)));",
  '};',
  'window.so = {',
  '  main,',
  '  last: () => main.sent.at(-1)?.operations ?? null,',
  // A change made elsewhere (another writer in a live session, another window): applied in main at once, its copy
  // reaching this window `lag` ms later.
  '  elsewhere: ([ops, lag]) => { const next = applyOperations(main.state, ops).state; main.state = next; main.revision++; const revision = main.revision; setTimeout(() => flushSync(() => { const s = useStore.getState().snapshot; if (s.revision < revision) useStore.setState({ snapshot: { ...s, state: next, revision } }); }), lag ?? 0); },',
  '  entry: () => main.state.collections.posts.entries.en_spring,',
  '  credits: (id) => main.state.collections.posts.entries[id ?? "en_spring"].authors ?? null,',
  '  defaultAuthor: () => main.state.collections.posts.settings.defaultAuthorId ?? null,',
  '  authors: () => Object.fromEntries(Object.values(main.state.authors?.authors ?? {}).map((a) => [a.name, a])),',
  '};'
].join('\n');

const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => (path === 'on' ? () => {} : path === 'project.apply' ? window.mainApply(...args) : Promise.resolve(undefined))
  });
  window.builder = any('');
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
        name: 'post-publish-at',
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

const AT = '2027-05-14T13:05';

/** A blog with one post, out of drafts, scheduled for `AT` (local time). */
const site = (): ProjectState =>
  applyOperations(createStarterState('blank', 'Harbour Notes', false), [
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'entry.create', collectionId: 'posts', entryId: 'en_spring', title: 'Spring classes', draft: false, authors: null }
  ] as EditOperation[]).state;

type So = { main: { sent: Array<{ operations: EditOperation[] }> }; entry(): { publishAt?: string } };

describe.skipIf(!browserInstalled)('a post’s Publish at field (#5718)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];

  const so = <T>(fn: (so: So) => T) =>
    page.evaluate(
      // oxlint-disable-next-line typescript/no-implied-eval -- the page runs this text as written
      (body) => new Function('so', `return (${body})(so)`)((globalThis as unknown as { so: So }).so),
      fn.toString()
    ) as Promise<T>;
  const field = () => page.getByLabel('Publish at', { exact: true });
  const sent = () => so((s) => s.main.sent.length);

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
    await page.evaluate((state) => (globalThis as unknown as { mount(s: unknown): void }).mount(state), site());
    await page.locator('#writer .post-details:not(.post-seo, .post-translations) .section-head').click();
    await field().waitFor({ state: 'visible' });
    await field().fill(AT);
    await field().blur();
    await expect.poll(() => so((s) => s.entry().publishAt)).toBeTruthy();
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  it('keeps the saved schedule when one segment is deleted and the field is left, saying so', async () => {
    const saved = await so((s) => s.entry().publishAt);
    const before = await sent();
    await field().focus();
    await page.keyboard.press('Backspace');
    expect(
      await field().evaluate((el) => [(el as { value: string }).value, (el as { validity: { badInput: boolean } }).validity.badInput])
    ).toEqual(['', true]);
    await page.getByRole('textbox', { name: 'Excerpt' }).first().click();
    await page.getByText('Finish the date and time or clear it.').waitFor();
    expect(await field().getAttribute('aria-invalid')).toBe('true');
    expect(await so((s) => s.entry().publishAt)).toBe(saved);
    expect(await sent()).toBe(before);
  });

  it('saves the schedule once the abandoned edit is finished, and the problem goes', async () => {
    await field().focus();
    await page.keyboard.press('Backspace');
    await page.getByRole('textbox', { name: 'Excerpt' }).first().click();
    await page.getByText('Finish the date and time or clear it.').waitFor();
    await field().fill('2027-06-01T09:30');
    await field().blur();
    await expect.poll(() => so((s) => s.entry().publishAt)).not.toBeUndefined();
    await page.getByText('Finish the date and time or clear it.').waitFor({ state: 'detached' });
    expect(new Date((await so((s) => s.entry().publishAt))!).getMonth()).toBe(5);
  });

  it('clears the schedule on purpose after a segment was deleted, leaving no part of the old date showing', async () => {
    await field().focus();
    await page.keyboard.press('Backspace');
    await page.getByRole('button', { name: 'Clear publish at' }).click();
    await expect.poll(() => so((s) => s.entry().publishAt)).toBeUndefined();
    await page.getByText('Finish the date and time or clear it.').waitFor({ state: 'detached' });
    expect(await field().evaluate((el) => (el as { validity: { badInput: boolean } }).validity.badInput)).toBe(false);
  });

  it('still clears the schedule on purpose', async () => {
    await page.getByRole('button', { name: 'Clear publish at' }).click();
    await expect.poll(() => so((s) => s.entry().publishAt)).toBeUndefined();
  });
});
