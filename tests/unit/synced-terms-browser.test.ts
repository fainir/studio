/**
 * A collection synced from a source keeps its Categories and tags (#6183): a sync files its read-only entries only
 * under terms the collection has, so the terms its source names are added here, from its options and from the
 * collection's toolbar, in the real Content panel and store over a stand-in for the preload bridge that applies edits
 * with the engine. A term synced entries are filed under, or whose archive a synced entry links to, keeps its name and
 * stays; one nothing synced uses is renamed and deleted as anywhere else.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { assetUsages } from '@pipeline/apply';
import { run } from './fixtures/seo-site';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://synced-terms.test';
const src = (path: string) => JSON.stringify(resolve('src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { PostsPanel } from ${src('renderer/src/panels/PostsPanel')};`,
  `import { PostWriter } from ${src('renderer/src/panels/PostWriter')};`,
  `import { ConfirmHost } from ${src('renderer/src/components/ConfirmDialog')};`,
  `import { useStore } from ${src('renderer/src/store')};`,
  `import { applyOperations } from ${src('pipeline/apply')};`,
  'window.mount = (state, assetUsage, collection, writer) => {',
  '  flushSync(() => useStore.setState({',
  "    screen: 'editor', snapshot: { workspaceKey: 'w', dir: '/project', state, assetUsage, missingAssets: [], revision: 1, history: { canUndo: false, canRedo: false, entries: [] }, readOnly: null }, pageId: state.site.homePageId,",
  "    leftTab: 'posts', post: null, postView: 'write', contentCollection: collection",
  '  }));',
  "  flushSync(() => createRoot(document.getElementById('root')).render(h('div', null, h(PostsPanel), writer ? h(PostWriter) : null, h(ConfirmHost))));",
  '};',
  // Main's side of an edit: applied by the engine, which refuses one that changes synced entries, and the project sent on.
  'window.edit = async (batch) => {',
  '  window.batches.push(batch);',
  '  const s = useStore.getState().snapshot;',
  '  let r;',
  "  try { r = applyOperations(s.state, batch.operations); } catch (e) { return { ok: false, revision: s.revision, error: { code: 'VALIDATION_FAILED', message: e.message } }; }",
  '  const revision = s.revision + 1;',
  '  useStore.setState({ snapshot: { ...s, state: r.state, revision } });',
  '  return { ok: true, revision, results: r.results };',
  '};',
  'window.so = {',
  '  snapshot: () => useStore.getState().snapshot,',
  '  toasts: () => useStore.getState().toasts.map((t) => t.text),',
  '  batches: () => window.batches',
  '};'
].join('\n');

const BRIDGE = `
  window.batches = [];
  const answers = {
    'project.apply': (batch) => window.edit(batch),
    'project.snapshot': () => Promise.resolve(window.so.snapshot())
  };
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => (answers[path] ? answers[path](...args) : path === 'on' ? () => {} : Promise.resolve(undefined))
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
        name: 'synced-terms',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The panel did not bundle');
  return chunk.code;
}

/**
 * Posts synced from Ghost: "Community" files both posts, "Kept" is filed under by none but linked to from a synced
 * post's text, and "Spare" is used by nothing synced.
 */
function synced(): ProjectState {
  const s = run(
    createStarterState('business', 'Hearth Magazine', false),
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Community', termId: 'community' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Kept', termId: 'kept' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Spare', termId: 'spare' },
    { type: 'entry.create', collectionId: 'posts', entryId: 'en_one', title: 'One', publishedAt: '2026-05-01', draft: false },
    { type: 'entry.create', collectionId: 'posts', entryId: 'en_two', title: 'Two', publishedAt: '2026-04-01', draft: false }
  );
  const posts = s.collections.posts;
  posts.settings.sourceId = 'ghost';
  for (const [id, e] of Object.entries(posts.entries)) {
    e.source = { sourceId: 'ghost', externalId: id, syncedAt: '2026-12-01T00:00:00.000Z', contentHash: id };
    e.terms = { tags: ['community'] };
  }
  posts.entries.en_two.body = [
    {
      type: 'p',
      spans: [{ text: 'More ' }, { text: 'kept', link: { type: 'collection', target: 'posts', term: { taxonomy: 'tags', id: 'kept' } } }]
    }
  ] as unknown as (typeof posts.entries)['en_two']['body'];
  s.sources = { ghost: { id: 'ghost', name: 'Ghost', collectionId: 'posts' } } as unknown as ProjectState['sources'];
  return s;
}

describe.skipIf(!browserInstalled)('a synced collection’s categories and tags (#6183)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];

  const so = <R = unknown>(name: string): Promise<R> =>
    page.evaluate((name) => (globalThis as unknown as { so: Record<string, () => unknown> }).so[name](), name) as Promise<R>;
  const project = async () => (await so<{ state: ProjectState }>('snapshot')).state;
  /** The Content panel on Posts, with the collection's main list beside it unless `writer` is false (the sidebar's empty state shows then). */
  async function mount(state: ProjectState, writer = true) {
    await page.evaluate(
      ([state, usage, writer]) =>
        (globalThis as unknown as { mount(s: unknown, u: unknown, c: string, w: boolean): void }).mount(state, usage, 'posts', writer),
      [state as unknown, assetUsages(state), writer] as const
    );
  }
  /** Categories and tags, from the collection's options, on its Tags tab. */
  async function openTags() {
    await page.getByTestId('collection-options-posts').click();
    await page.getByRole('menuitem', { name: /^Categories and tags…/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Categories and tags' });
    await dialog.getByRole('tab', { name: 'Tags' }).click();
    return dialog;
  }

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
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
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  it('offers Categories and tags from the options and the toolbar, and adds a term its source names, its posts left as they are', async () => {
    const before = synced();
    await mount(before);
    await page.getByTestId('collection-options-posts').click();
    const item = page.getByRole('menuitem', { name: /^Categories and tags…/ });
    await expect.poll(() => item.textContent()).toContain('Add the categories and tags its source names');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.getByRole('menu').count()).toBe(0);

    // The collection's toolbar above its list opens it too.
    await page
      .locator('.post-bar')
      .getByRole('button', { name: /^Categories and tags…/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Categories and tags' });
    await dialog.getByRole('tab', { name: 'Tags' }).click();
    await dialog.getByRole('textbox', { name: 'New tag name' }).fill('Restoration');
    await dialog.getByRole('button', { name: 'Add tag' }).click();
    await expect
      .poll(async () => (await project()).collections.posts.settings.taxonomies?.tags?.terms.restoration?.label)
      .toBe('Restoration');
    const after = await project();
    expect(after.collections.posts.entries).toEqual(before.collections.posts.entries);
    expect(after.collections.posts.settings.sourceId).toBe('ghost');
    expect(Object.keys(after.collections.posts.settings.taxonomies?.tags?.terms ?? {})).toEqual([
      'community',
      'kept',
      'spare',
      'restoration'
    ]);
  });

  it('keeps a term synced posts are filed under, or link to, as it is, and renames and deletes one nothing synced uses', async () => {
    await mount(synced());
    const dialog = await openTags();
    const row = (id: string) => dialog.locator(`.term-row[data-term="${id}"]`);
    await expect
      .poll(() => row('community').textContent())
      .toContain('Synced posts are filed under it, so it can’t be renamed or deleted here.');
    expect(await row('kept').textContent()).toContain('Synced text links to its archive, so it can’t be renamed or deleted here.');
    for (const id of ['community', 'kept']) {
      expect(
        await row(id)
          .getByRole('button', { name: /^Rename/ })
          .getAttribute('aria-disabled')
      ).toBe('true');
      expect(
        await row(id)
          .getByRole('button', { name: /^Delete/ })
          .getAttribute('aria-disabled')
      ).toBe('true');
    }
    // Clicked all the same, they change nothing: the reason is said instead.
    for (const id of ['community', 'kept']) {
      await row(id)
        .getByRole('button', { name: /^Rename/ })
        .click({ force: true });
      expect(await dialog.locator('.term-name-input').count()).toBe(0);
      await row(id)
        .getByRole('button', { name: /^Delete/ })
        .click({ force: true });
    }
    await expect.poll(() => so<string[]>('toasts')).toContain('Synced text links to its archive, so it can’t be renamed or deleted here.');
    await expect.poll(() => so<string[]>('toasts')).toContain('Synced posts are filed under it, so it can’t be renamed or deleted here.');
    expect(await so<unknown[]>('batches')).toEqual([]);

    expect(
      await row('spare')
        .getByRole('button', { name: /^Rename/ })
        .getAttribute('aria-disabled')
    ).toBeNull();
    await row('spare')
      .getByRole('button', { name: /^Rename/ })
      .click();
    await dialog.locator('.term-name-input').fill('Extra');
    await dialog.getByRole('button', { name: 'Save name' }).click();
    await expect.poll(async () => (await project()).collections.posts.settings.taxonomies?.tags?.terms.extra?.label).toBe('Extra');
    expect((await project()).collections.posts.entries.en_one.terms).toEqual({ tags: ['community'] });

    await row('extra')
      .getByRole('button', { name: /^Delete/ })
      .click();
    await page.getByRole('button', { name: 'Delete tag' }).click();
    await expect
      .poll(async () => Object.keys((await project()).collections.posts.settings.taxonomies?.tags?.terms ?? {}))
      .toEqual(['community', 'kept']);
  });

  it('offers Categories and tags in an empty synced collection, whose empty grouping says to add the terms its source names', async () => {
    const s = synced();
    s.collections.posts.entries = {};
    await mount(s, false);
    await page
      .locator('.posts-empty')
      .getByRole('button', { name: /^Categories and tags/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Categories and tags' });
    await expect
      .poll(() => dialog.getByRole('tabpanel').textContent())
      .toContain('No categories yet. Add the ones its source names above, then sync again to file its posts under them.');
  });
});
