/**
 * Client review in a real browser, with the app's own styles (#1134, #5931): its own dialog, the captured rounds in a
 * rail beside the round being prepared. Pages and widths chosen, a round captured (and stopped), an earlier round saved
 * as one file, deleted once confirmed, or used for a new round, with drafts shown only when the author chooses them.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import { controlHeights } from './control-heights';

const DEFAULT_WIDTHS = [
  { label: 'Desktop', width: 1440 },
  { label: 'Phone', width: 390 }
];
const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://client-review.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

/**
 * The dialog drawn as the editor draws it (Editor.tsx): while the store's modal is Client review of the project open,
 * and gone when another project opens.
 */
/** The progress bar as the page holds it: what it reads, without the DOM types this tsconfig leaves out. */
interface Bar {
  value: number;
  max: number;
}

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { ConfirmHost } from ${renderer('components/ConfirmDialog')};`,
  `import { ClientReviewDialog } from ${renderer('panels/ClientReview')};`,
  `import { useStore } from ${renderer('store')};`,
  `import { registerFlush } from ${renderer('lib/pending')};`,
  'const state = window.__project;',
  "flushSync(() => useStore.setState({ screen: 'editor', modal: { kind: 'client-review', opening: 'w1' }, snapshot: { state, revision: 1, workspaceKey: 'w1', conflicts: [], diagnostics: [] } }));",
  'function Host() {',
  '  const modal = useStore((s) => s.modal);',
  '  const opening = useStore((s) => s.snapshot?.workspaceKey);',
  "  return h('div', null, modal?.kind === 'client-review' && modal.opening === opening ? h(ClientReviewDialog, { opening: modal.opening }) : null, h(ConfirmHost));",
  '}',
  "flushSync(() => createRoot(document.getElementById('root')).render(h(Host)));",
  // What the main process reports later (the preview's state), for a test to send.
  'window.__setRuntime = (runtime) => flushSync(() => useStore.setState({ runtime }));',
  // An edit still being saved, held until the test lets it land: a capture waits for it (#1891).
  'window.__holdEdits = () => { let release; const held = new Promise((r) => (release = r)); const gone = registerFlush(() => held); return () => (release(), gone()); };',
  // Another project opened, or this one changed (by a collaborator, say), for a test to send.
  'window.__setOpening = (workspaceKey) => flushSync(() => useStore.setState((s) => ({ snapshot: { ...s.snapshot, workspaceKey } })));',
  'window.__setProject = (state) => flushSync(() => useStore.setState((s) => ({ snapshot: { ...s.snapshot, state, revision: s.snapshot.revision + 1 } })));'
].join('\n');

/**
 * The bridge with the client review's calls answered (#1134): one edition captured earlier, and every capture, save and
 * delete held until the test settles it, each call recorded on window.__calls. What the main process sends (a capture's
 * progress, #1413) is sent by the test with window.__emit.
 */
const REVIEW_BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: () => any('')
  });
  const edition = (id, createdAt) => ({ editionId: id, createdAt, siteName: 'Test Studio', revision: 1, basePath: '', routes: [{ route: '/', title: 'Home' }], widths: [{ label: 'Desktop', width: 1440 }, { label: 'Phone', width: 390 }], captures: [{ route: '/', width: 1440, status: 'captured', file: 'images/001-1440.png', height: 900, sha256: 'a' }, { route: '/', width: 390, status: 'unavailable', reason: 'fonts', detail: 'Some fonts failed to load: Inter.' }], siteDigest: 'a', contentDigest: 'b' });
  window.__editions = [edition('2026-11-20T09-00-00Z-0badc0de', '2026-11-20T09:00:00.000Z')];
  window.__calls = [];
  window.__settle = null;
  const held = (name, args) => new Promise((resolve) => { window.__calls.push([name, ...args]); window.__settle = resolve; });
  const project = new Proxy({}, { get: (_, key) =>
    key === 'reviewEditions' ? async () => window.__editions
    : key === 'captureReviewEdition' ? (...a) => held('capture', a).then((r) => { if (r.ok) window.__editions = [r.edition, ...window.__editions]; return r; })
    : key === 'exportReviewSheet' ? (...a) => held('save', a)
    : key === 'stopReviewCapture' ? async (...a) => void window.__calls.push(['stop', ...a])
    : key === 'deleteReviewEdition' ? (...a) => held('delete', a).then((r) => { if (r.ok) window.__editions = window.__editions.filter((e) => e.editionId !== a[0]); return r; })
    : any('project.' + String(key)) });
  const listeners = new Map();
  const on = (channel, cb) => {
    listeners.set(channel, [...(listeners.get(channel) ?? []), cb]);
    return () => listeners.set(channel, (listeners.get(channel) ?? []).filter((f) => f !== cb));
  };
  window.__emit = (channel, payload) => (listeners.get(channel) ?? []).forEach((cb) => cb(payload));
  window.builder = new Proxy({}, { get: (_, key) => (key === 'project' ? project : key === 'on' ? on : key === 'then' ? undefined : any(String(key))) });
  window.__edition = edition;
`;

const EARLIER = '2026-11-20T09-00-00Z-0badc0de';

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
        name: 'client-review',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('Client review did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  if (!styles.includes('.client-review-rail')) throw new Error('Client review’s styles did not bundle');
  return { script: chunk.code, styles };
}

describe.skipIf(!browserInstalled)('Client review dialog (#5931)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page;
  let errors: string[];
  const business = createStarterState('business', 'Test Studio', false);
  const blank: ProjectState = (() => {
    const s = createStarterState('blank', 'Test Studio', false);
    return { ...s, site: { ...s.site, baseUrl: 'https://studio.example' } };
  })();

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

  /**
   * A draft page Internal bridge plan, linked from Home and from the text of a published post (#1884): a round waits on
   * the links unless it shows the draft too.
   */
  const draftLinked = (() => {
    const start = createStarterState('blank', 'Test Studio', false);
    const home = { kind: 'page' as const, id: start.site.homePageId };
    const { state } = applyOperations(start, [
      { type: 'page.create', pageId: 'pg_plan', title: 'Internal bridge plan', route: '/bridge-plan/' },
      { type: 'page.update', pageId: 'pg_plan', draft: true },
      { type: 'node.insert', newNodeId: 'n_plan', owner: home, parentId: null, componentId: 'cta.banner' },
      { type: 'instance.setProp', owner: home, nodeId: 'n_plan', prop: 'primaryLabel', value: 'Bridge plan' },
      { type: 'instance.setProp', owner: home, nodeId: 'n_plan', prop: 'primaryLink', value: { type: 'page', target: 'pg_plan' } },
      { type: 'collection.create', collectionId: 'posts' },
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'en_notes',
        title: 'Riverside inspection notes',
        publishedAt: '2026-11-01',
        draft: false,
        body: ['Read [the bridge plan](/bridge-plan/) first.']
      }
    ]);
    return state;
  })();

  /**
   * Client review opened on a project (the blank starter unless `state`), its rounds read. `editions`, a script run
   * after the bridge, sets the rounds the project has (window.__editions) in place of the one earlier round.
   */
  const open = async ({ state = blank, editions }: { state?: ProjectState; editions?: string } = {}) => {
    page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })).newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script>${REVIEW_BRIDGE}${editions ? `window.__editions = ${editions};` : ''}window.__project = ${JSON.stringify(state).replace(/</g, '\\u003c')};</script><script src="/app.js"></script>`
      });
    });
    await page.goto(`${SITE}/`);
    await page.locator('.client-review').waitFor();
    await expect.poll(() => page.locator('.client-review-rail').innerText()).not.toContain('Loading…');
    // The dialog pops in: used once it is where it stays.
    await page.waitForFunction('document.getAnimations().every((a) => a.playState !== "running")');
  };

  const dialog = () => page.getByRole('dialog', { name: 'Client review' });
  const rows = () => page.locator('nav.client-review-rail [data-round]');
  const capture = () => page.locator('.modal-foot .btn-primary');
  const status = () => page.locator('.modal-foot .client-review-status');
  /** What the footer says beside its buttons: why Capture waits, what it will take, or what is under way. */
  const statusText = async () => (await status().innerText()).replace(/\s+/g, ' ').trim();
  const outcome = () => page.locator('.client-review-outcome');
  const closeButton = () => dialog().locator('.modal-head').getByRole('button', { name: 'Close' });
  /** A page's box in the list, by its address exactly (Home's `/` is in every address). */
  const pageBox = (route: string) =>
    page
      .locator('.client-review-page-list li')
      .filter({ has: page.locator('.client-review-route').getByText(route, { exact: true }) })
      .getByRole('checkbox');
  const checked = () => page.locator('.client-review-page-list input:checked').count();
  const active = (script: string) => page.evaluate(`(() => { const el = document.activeElement; return ${script}; })()`);
  const announced = () => page.locator('.modal-body > span.sr-only[role="status"]').innerText();
  const calls = () => page.evaluate<unknown[][]>(`window.__calls`);
  /** The pictures table's cells, row by row, by what each holds (planned, pending, current, taken, missing). */
  const cells = () =>
    page.evaluate<string[][]>(
      `[...document.querySelectorAll('.client-review-compose .client-review-table tbody tr')].map((tr) => [...tr.querySelectorAll('.client-review-cell')].map((c) => [...c.classList].find((k) => k.startsWith('is-')).slice(3)))`
    );

  it('captures chosen pages and saves an earlier round as one file (#1134)', async () => {
    await open();
    // It opens on the round being prepared, at New round, with the home page chosen.
    expect(await active(`el?.classList.contains('client-review-new')`)).toBe(true);
    expect(await page.locator('.client-review-new').getAttribute('aria-current')).toBe('true');
    expect(await pageBox('/').isChecked()).toBe(true);
    expect(await checked()).toBe(1);

    // The earlier round is listed with what it holds, the picture it is missing counted (#1849).
    expect(await rows().count()).toBe(1);
    const earlier = rows().first();
    expect(await earlier.getAttribute('data-round')).toBe(EARLIER);
    expect(await earlier.locator('time').count()).toBe(0);
    const said = await earlier.innerText();
    expect(said).toContain('1 page');
    expect(said).toContain('Desktop and Phone');
    expect(said).toContain('1 picture not taken');

    // Opened, it names when it was made and the reference a client quotes (#5827), and the picture it is missing
    // with its width and why, before it is saved.
    await earlier.click();
    expect(await earlier.getAttribute('aria-current')).toBe('true');
    const detail = page.locator('.client-review-detail');
    expect(await detail.locator('time').getAttribute('datetime')).toBe('2026-11-20T09:00:00.000Z');
    expect(await detail.locator('.client-review-ref').innerText()).toBe(EARLIER);
    expect(await detail.locator('h4').first().innerText()).toBe('1 of 2 pictures taken, 1 page at 2 widths');
    expect(await detail.getByRole('list', { name: 'The picture not taken' }).innerText()).toBe(
      'Home (/) at Phone (390 px): Some fonts failed to load: Inter.'
    );
    expect(await detail.locator('.client-review-table .client-review-cell.is-missing').innerText()).toBe(
      'Not taken: Some fonts failed to load: Inter.'
    );
    // Delete round, Use for a new round and Save as one file share one height (#3389).
    const heights = await controlHeights(page.locator('.modal-foot'));
    expect(heights).toHaveLength(3);
    expect(new Set(heights).size).toBe(1);

    // Saving it: everything else waits while the chooser is open.
    const save = page.getByRole('button', { name: 'Save as one file' });
    await save.click();
    await expect.poll(calls).toEqual([['save', EARLIER]]);
    expect(await statusText()).toBe('Saving the review pages…');
    expect(await closeButton().isDisabled()).toBe(true);
    for (const b of [page.locator('.client-review-new'), page.getByRole('button', { name: 'Use for a new round' }), save])
      expect(await b.getAttribute('aria-disabled')).toBe('true');
    await page.evaluate(
      `window.__settle({ ok: true, path: '/Users/me/Documents/test-studio-review.html', message: 'Saved the review pages as one file.' })`
    );
    // Said with the round's own name (its date), with the picture its file shows in its place said once.
    await expect.poll(() => outcome().innerText()).toMatch(/^Saved the round of .+ as one file\./);
    expect(await outcome().innerText()).toContain('Home (/) at Phone (390 px): Some fonts failed to load: Inter.');
    expect(await outcome().innerText()).toContain('/Users/me/Documents/test-studio-review.html');
    expect(await outcome().getAttribute('class')).toContain('is-partial');
    expect(await page.locator('.client-review-missing').count()).toBe(1);
    expect(await outcome().getByRole('button', { name: 'Show in folder' }).count()).toBe(1);
    await expect.poll(announced).toMatch(/^Saved the round of .+ as one file\.$/);
    // A save keeps focus where the author was: on Save.
    expect(await active(`el?.textContent.trim()`)).toBe('Save as one file');
    expect(await save.getAttribute('aria-disabled')).toBeNull();
    expect(await closeButton().isDisabled()).toBe(false);

    // A cancelled chooser goes back to its button, saying nothing.
    await save.click();
    await expect.poll(() => calls().then((c) => c.length)).toBe(2);
    // The chooser takes focus while it is open.
    await page.locator('.client-review-new').focus();
    await page.evaluate(`window.__settle({ ok: false })`);
    await expect.poll(() => active(`el?.textContent.trim()`)).toBe('Save as one file');

    // Capturing: with no page chosen it says so and asks for nothing.
    await page.locator('.client-review-new').click();
    expect(await capture().innerText()).toBe('Capture 2 pictures');
    await pageBox('/').uncheck();
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    expect(await statusText()).toBe('Choose at least one page.');
    expect(await page.locator('.client-review-scope-empty').innerText()).toBe(
      'Choose pages on the left to see the pictures this round makes.'
    );
    await capture().click({ force: true });
    expect((await calls()).length).toBe(2);
    await pageBox('/').check();
    expect(await statusText()).toBe('1 page at 2 widths');
    await capture().click();
    await expect
      .poll(() => page.evaluate(`window.__calls.at(-1)`))
      .toEqual(['capture', { routes: ['/'], widths: DEFAULT_WIDTHS, id: expect.any(String) }]);
    await expect.poll(statusText).toBe('Capturing this round. Escape or Stop capture ends it.');
    expect(await page.locator('.client-review-progress-block strong').innerText()).toBe('Building the pages');
    expect(await pageBox('/').isDisabled()).toBe(true);
    expect(await closeButton().isDisabled()).toBe(true);
    await page.evaluate(
      `window.__settle({ ok: true, path: '/p', message: 'Captured 2 pictures.', edition: { ...window.__edition('2026-11-27T10-00-00Z-1badc0de', new Date().toISOString()), captures: [{ route: '/', width: 1440, status: 'captured', file: 'images/001-1440.png', height: 900, sha256: 'a' }, { route: '/', width: 390, status: 'captured', file: 'images/001-390.png', height: 900, sha256: 'a' }] } })`
    );
    // The round kept is listed first and shown, with focus on its row.
    await expect.poll(() => rows().count()).toBe(2);
    expect(await rows().first().getAttribute('data-round')).toBe('2026-11-27T10-00-00Z-1badc0de');
    expect(await rows().first().getAttribute('aria-current')).toBe('true');
    await expect.poll(() => active(`el?.dataset.round`)).toBe('2026-11-27T10-00-00Z-1badc0de');
    expect(await outcome().innerText()).toBe('Captured 2 pictures.');
    // A whole round names nothing missing, and is said as a success.
    expect(await page.locator('.client-review-missing').count()).toBe(0);
    expect(await rows().first().locator('.client-review-rail-missing').count()).toBe(0);
    expect(await outcome().getAttribute('class')).toContain('is-done');
    expect(await outcome().getAttribute('class')).not.toContain('danger');
    expect(await page.locator('.client-review-detail h4').first().innerText()).toBe('2 pictures of 1 page at 2 widths');

    // A partial one names the page, the width and why, where the author reads the outcome, and its row counts it (#1849).
    await page.locator('.client-review-new').click();
    expect(await pageBox('/').isChecked()).toBe(true);
    const asked = (await calls()).length;
    await capture().click();
    await expect.poll(() => calls().then((c) => c.length)).toBe(asked + 1);
    const tall = 'The page is 17668 px tall at this width, more than the 16384 px a capture can hold.';
    await page.evaluate(
      `window.__settle({ ok: true, path: '/p', message: 'Captured 1 of 2 pictures; 1 could not be taken.', edition: { ...window.__edition('2026-11-27T11-00-00Z-2badc0de', new Date().toISOString()), routes: [{ route: '/guide/', title: 'Visitor guide' }], captures: [{ route: '/guide/', width: 1440, status: 'captured', file: 'images/001-1440.png', height: 14576, sha256: 'a' }, { route: '/guide/', width: 390, status: 'unavailable', reason: 'too-tall', detail: ${JSON.stringify(tall)} }] } })`
    );
    await expect.poll(() => rows().count()).toBe(3);
    await expect.poll(() => outcome().innerText()).toContain('Captured 1 of 2 pictures; 1 could not be taken.');
    expect(await outcome().getByRole('list', { name: 'The picture not taken' }).innerText()).toBe(
      `Visitor guide (/guide/) at Phone (390 px): ${tall}`
    );
    expect(await outcome().getAttribute('class')).toContain('instance');
    expect(await outcome().getAttribute('class')).toContain('is-partial');
    expect(await rows().first().locator('.client-review-rail-missing').innerText()).toBe('1 picture not taken');
    expect(await page.locator('.client-review-detail h4').first().innerText()).toBe('1 of 2 pictures taken, 1 page at 2 widths');
  });

  it('chooses every published page or none, and captures the widths, round and note chosen (#2138)', async () => {
    await open({ state: draftLinked });
    const boxes = page.locator('.client-review-page-list input[type="checkbox"]');
    const total = await boxes.count();
    expect(total).toBeGreaterThan(2);
    const clear = page.getByRole('button', { name: 'Clear selection' });
    await clear.click();
    expect(await checked()).toBe(0);
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    // With nothing chosen there is nothing to clear, and it says so.
    expect(await clear.getAttribute('aria-disabled')).toBe('true');
    // Every published page and entry, and no draft the author did not tick.
    const addAll = page.getByRole('button', { name: 'Add all published' });
    await addAll.click();
    expect(await checked()).toBe(total - 1);
    expect(await page.locator('.client-review-count').innerText()).toBe(`${total - 1} of ${total} pages chosen`);
    // With every published page chosen it has nothing left to do, and says so.
    expect(await addAll.getAttribute('aria-disabled')).toBe('true');
    const draft = pageBox('/bridge-plan/');
    expect(await draft.isChecked()).toBe(false);
    // A ticked draft stays ticked.
    await draft.check();
    await pageBox('/').uncheck();
    expect(await addAll.getAttribute('aria-disabled')).toBeNull();
    await addAll.click();
    expect(await checked()).toBe(total);

    const width = (name: string) => page.locator('.client-review-width', { hasText: name });
    const custom = page.getByRole('textbox', { name: /^Custom width in pixels, 320 to 2560/ });
    const error = page.locator('.client-review-error');
    // Desktop and Phone to start with; a tablet's width offered beside them.
    expect(await width('Desktop').getAttribute('aria-pressed')).toBe('true');
    expect(await width('Phone').getAttribute('aria-pressed')).toBe('true');
    expect(await width('Tablet').getAttribute('aria-pressed')).toBe('false');
    await width('Desktop').click();
    await width('Phone').click();
    expect(await width('Desktop').getAttribute('aria-pressed')).toBe('false');
    // No width at all is said by Capture, not as an error under the widths.
    expect(await error.count()).toBe(0);
    expect(await statusText()).toBe('Choose at least one width.');
    expect(await page.locator('.client-review-scope-empty').innerText()).toBe('Choose a width to see the pictures this round makes.');
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    await width('Tablet').click();
    expect(await capture().getAttribute('aria-disabled')).toBeNull();
    expect(await capture().innerText()).toBe(`Capture ${total} pictures`);
    // A short number still being typed is on its way to a width: Capture waits, and the error waits for the field to
    // be left.
    await custom.fill('31');
    expect(await error.count()).toBe(0);
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    expect(await statusText()).toBe('Finish the custom width, or clear it, to capture.');
    // The widths already on stay in the table meanwhile.
    expect(await page.locator('.client-review-compose .client-review-table thead th').allInnerTexts()).toEqual([
      'Page',
      'Tablet\n834 px',
      'Remove'
    ]);
    await custom.blur();
    expect(await error.innerText()).toBe('The custom width must be a whole number of pixels from 320 to 2560.');
    expect(await statusText()).toBe('Fix the custom width, or clear it, to capture.');
    // Once said, it stays when the field is returned to, until the width changes.
    await custom.focus();
    expect(await error.count()).toBe(1);
    for (const bad of ['319', '2561', '12.5', 'wide', '   80000']) {
      await custom.fill(bad);
      await custom.blur();
      expect(await error.innerText()).toBe('The custom width must be a whole number of pixels from 320 to 2560.');
      expect(await statusText()).toBe('Fix the custom width, or clear it, to capture.');
      expect(await custom.getAttribute('aria-invalid')).toBe('true');
      expect(await capture().getAttribute('aria-disabled')).toBe('true');
    }
    await custom.fill('834');
    expect(await error.innerText()).toBe('834 px is asked for twice.');
    await custom.fill('1024');
    expect(await error.count()).toBe(0);
    expect(await custom.getAttribute('aria-invalid')).toBeNull();
    expect(await capture().innerText()).toBe(`Capture ${total * 2} pictures`);

    const round = page.getByRole('textbox', { name: 'Round name (optional)' });
    const note = page.getByRole('textbox', { name: 'Note for the reviewer (optional)' });
    await round.fill('  Round 2: Pricing ');
    await note.fill('Check the new prices.');
    await capture().click();
    await expect.poll(() => page.evaluate(`window.__calls.at(-1)?.[0]`)).toBe('capture');
    const asked = await page.evaluate<Record<string, unknown>>(`window.__calls.at(-1)[1]`);
    expect(asked).toMatchObject({
      widths: [
        { label: 'Custom', width: 1024 },
        { label: 'Tablet', width: 834 }
      ],
      round: 'Round 2: Pricing',
      note: 'Check the new prices.',
      drafts: ['pg_plan']
    });
    expect(asked.routes).toHaveLength(total);
    // While it captures, the round is named under its progress.
    expect(await page.locator('.client-review-progress-block').innerText()).toContain('For “Round 2: Pricing”');
    // A capture that fails keeps the words for the next try; one that succeeds starts the next round afresh.
    await page.evaluate(`window.__settle({ ok: false, message: 'The review build failed.' })`);
    await expect.poll(() => capture().getAttribute('aria-disabled')).toBeNull();
    expect(await outcome().innerText()).toBe('The review build failed.');
    expect(await outcome().getAttribute('class')).toContain('danger');
    expect(await round.inputValue()).toBe('  Round 2: Pricing ');
    expect(await note.inputValue()).toBe('Check the new prices.');
    expect(await custom.inputValue()).toBe('1024');
    await capture().click();
    await expect.poll(() => calls().then((c) => c.length)).toBe(2);
    await page.evaluate(
      `window.__settle({ ok: true, path: '/p', message: 'Captured 2 pictures.', edition: { ...window.__edition('2026-11-27T10-00-00Z-1badc0de', new Date().toISOString()), round: 'Round 2: Pricing', note: 'Check the new prices.' } })`
    );
    await expect.poll(() => rows().count()).toBe(2);
    const row = rows().first();
    expect(await row.locator('strong').innerText()).toBe('Round 2: Pricing');
    expect(await row.locator('.client-review-rail-note').innerText()).toBe('Check the new prices.');
    expect(await page.locator('.client-review-detail h3').innerText()).toBe('Round 2: Pricing');
    expect(await page.locator('.client-review-detail .client-review-note').innerText()).toBe('Check the new prices.');
    await page.locator('.client-review-new').click();
    expect(await round.inputValue()).toBe('');
    expect(await note.inputValue()).toBe('');
    expect(await custom.inputValue()).toBe('');
    expect(await width('Desktop').getAttribute('aria-pressed')).toBe('true');
    expect(await width('Tablet').getAttribute('aria-pressed')).toBe('false');
    expect(await checked()).toBe(1);
  });

  it('deletes a captured round only once the author confirms it (#2138)', async () => {
    await open();
    await rows().first().click();
    const remove = page.locator('.modal-foot').getByRole('button', { name: 'Delete round' });
    const question = page.getByRole('dialog', { name: 'Delete this round?' });
    await remove.click();
    await question.waitFor();
    expect(await question.innerText()).toContain(`reference ${EARLIER}`);
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => question.count()).toBe(0);
    expect(await calls()).toEqual([]);
    expect(await rows().count()).toBe(1);
    await remove.click();
    await question.getByRole('button', { name: 'Delete round' }).click();
    await expect.poll(calls).toEqual([['delete', EARLIER, 'w1']]);
    expect(await statusText()).toBe('Deleting the round…');
    expect(await closeButton().isDisabled()).toBe(true);
    await page.evaluate(`window.__settle({ ok: true, message: 'Deleted the round.' })`);
    await expect.poll(() => rows().count()).toBe(0);
    // The last round gone, the dialog is back on New round, with focus there and the outcome said.
    await expect.poll(() => active(`el?.classList.contains('client-review-new')`)).toBe(true);
    expect(await page.locator('.client-review-new').getAttribute('aria-current')).toBe('true');
    expect(await outcome().innerText()).toBe('Deleted the round.');
    await expect.poll(announced).toBe('Deleted the round.');
    expect(await page.locator('.client-review-rail').innerText()).toContain(
      'Each round you capture is kept here, to save again or build on later.'
    );
  });

  it('takes back the delete question when the project changes under it (#2138)', async () => {
    await open();
    await rows().first().click();
    await page.locator('.modal-foot').getByRole('button', { name: 'Delete round' }).click();
    const question = page.getByRole('dialog', { name: 'Delete this round?' });
    await question.waitFor();
    await page.evaluate(`window.__setOpening('w2')`);
    await expect.poll(() => question.count()).toBe(0);
    expect(await dialog().count()).toBe(0);
    expect(await calls()).toEqual([]);
  });

  it('waits to capture while the website tools are set up, and still saves an earlier round (#1395)', async () => {
    await open();
    await page.evaluate(`window.__setRuntime({ state: 'preparing', message: 'Setting up website tools…' })`);
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    expect(await statusText()).toBe('Capturing waits until the website tools are set up. Earlier rounds can still be saved.');
    // Clicked all the same, it starts nothing.
    await capture().dispatchEvent('click');
    expect(await calls()).toEqual([]);
    await rows().first().click();
    expect(await page.getByRole('button', { name: 'Save as one file' }).getAttribute('aria-disabled')).toBeNull();
    // Tools ready, preview still starting: it captures.
    await page.evaluate(`window.__setRuntime({ state: 'starting' })`);
    await page.locator('.client-review-new').click();
    expect(await capture().getAttribute('aria-disabled')).toBeNull();
    await capture().click();
    await expect.poll(() => page.evaluate(`window.__calls.at(-1)?.[0]`)).toBe('capture');
  });

  it('offers a draft to capture only when chosen, labelled a draft, while the website links to it (#1848)', async () => {
    await open({ state: draftLinked });
    const draft = page.locator('.client-review-page-list li', { hasText: '/bridge-plan/' });
    expect(await draft.locator('.badge').innerText()).toBe('Draft');
    expect(await draft.getByRole('checkbox', { name: /^Draft Internal bridge plan/ }).isChecked()).toBe(false);
    // Home and the post link to the draft: a round without it waits, as the website export does.
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    const hold = status().locator('.client-review-hold > span');
    expect(await statusText()).toBe(
      'The website links to Internal bridge plan, a draft this round leaves out. Choose it too, or change the link, to capture. Choose it'
    );
    await capture().click({ force: true });
    expect(await calls()).toEqual([]);
    // Chosen from the reason Capture waits, the round shows it, said as a draft in the table and by Capture.
    await hold.getByRole('button', { name: 'Choose it' }).click();
    expect(await draft.getByRole('checkbox').isChecked()).toBe(true);
    expect(await capture().getAttribute('aria-disabled')).toBeNull();
    expect(await statusText()).toBe('2 pages at 2 widths Includes a draft');
    expect(await status().locator('.badge').innerText()).toBe('Includes a draft');
    expect(await page.locator('.client-review-compose .client-review-table tbody tr').nth(1).locator('th .badge').innerText()).toBe(
      'Draft'
    );
    expect(await page.locator('.client-review-scope .client-review-aside').innerText()).toBe(
      'A draft is shown in this review only. It stays out of the website until it is published.'
    );
    await capture().click();
    await expect
      .poll(() => page.evaluate(`window.__calls.at(-1)`))
      .toEqual(['capture', { routes: ['/', '/bridge-plan/'], widths: DEFAULT_WIDTHS, id: expect.any(String), drafts: ['pg_plan'] }]);
    await page.evaluate(
      `window.__settle({ ok: true, path: '/p', message: 'Captured 4 pictures.', edition: { ...window.__edition('2026-11-27T10-00-00Z-1badc0de', new Date().toISOString()), routes: [{ route: '/', title: 'Home' }, { route: '/bridge-plan/', title: 'Internal bridge plan', draft: true, pageId: 'pg_plan' }], captures: ['/', '/bridge-plan/'].flatMap((route, i) => [1440, 390].map((width) => ({ route, width, status: 'captured', file: 'images/00' + (i + 1) + '-' + width + '.png', height: 900, sha256: 'a' }))) } })`
    );
    await expect.poll(() => rows().count()).toBe(2);
    expect(await rows().first().locator('.client-review-rail-holds').first().innerText()).toMatch(/^2 pages\b/);
    expect(await rows().first().locator('.badge').innerText()).toBe('1 draft');
    expect(await page.locator('.client-review-detail h4').first().innerText()).toBe('4 pictures of 2 pages at 2 widths');
    expect(await page.locator('.client-review-detail tbody tr').nth(1).locator('th .badge').innerText()).toBe('Draft');
  });

  it('offers a draft entry that is linked to, and captures it once ticked (#2327)', async () => {
    const state = applyOperations(draftLinked, [
      { type: 'page.update', pageId: 'pg_plan', draft: false },
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'en_next',
        title: 'Summer closures',
        publishedAt: '2026-12-01',
        body: ['Soon.']
      },
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_notes', body: ['Read [the closures](/blog/summer-closures/) first.'] }
    ]).state;
    state.site.baseUrl = 'https://studio.example';
    await open({ state });
    const draft = page.locator('.client-review-page-list li', { hasText: '/blog/summer-closures/' });
    expect(await draft.locator('.badge').innerText()).toBe('Draft');
    expect(await draft.getByRole('checkbox').isChecked()).toBe(false);
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    expect(await statusText()).toBe(
      'The website links to Summer closures, a draft this round leaves out. Choose it too, or change the link, to capture. Choose it'
    );
    await draft.getByRole('checkbox').check();
    expect(await capture().getAttribute('aria-disabled')).toBeNull();
    await capture().click();
    await expect
      .poll(() => page.evaluate(`window.__calls.at(-1)`))
      .toEqual([
        'capture',
        { routes: ['/', '/blog/summer-closures/'], widths: DEFAULT_WIDTHS, id: expect.any(String), draftEntries: ['en_next'] }
      ]);
  });

  it('captures nothing when a chosen draft entry is published while its edits are being saved (#2327)', async () => {
    const drafted = applyOperations(draftLinked, [
      { type: 'page.update', pageId: 'pg_plan', draft: false },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_next', title: 'Summer closures', publishedAt: '2026-12-01' }
    ]).state;
    await open({ state: drafted });
    await pageBox('/blog/summer-closures/').check();
    const release = await page.evaluateHandle('window.__holdEdits()');
    await page.getByRole('button', { name: 'Capture 4 pictures' }).click();
    const published = applyOperations(drafted, [{ type: 'entry.update', collectionId: 'posts', entryId: 'en_next', draft: false }]).state;
    await page.evaluate(`window.__setProject(${JSON.stringify(published).replace(/</g, '\\u003c')})`);
    await release.evaluate((f: () => void) => f());
    await expect.poll(() => outcome().innerText()).toBe('The pages to capture changed. Check them, then capture again.');
    expect(await page.evaluate(`window.__calls.filter((c) => c[0] === 'capture').length`)).toBe(0);
  });

  it('captures the pages chosen, not only the home page, and says when a page is no longer published (#1134)', async () => {
    await open({ state: business });
    await pageBox('/about/').check();
    await page.getByRole('button', { name: 'Capture 4 pictures' }).click();
    await expect
      .poll(() => page.evaluate(`window.__calls.at(-1)`))
      .toEqual(['capture', { routes: ['/', '/about/'], widths: DEFAULT_WIDTHS, id: expect.any(String) }]);
    // The dialog stays as it is while it works: it can't be closed, nor another round opened.
    expect(await closeButton().isDisabled()).toBe(true);
    await page.locator('.client-review-new').click({ force: true });
    await rows().first().click({ force: true });
    expect(await page.locator('.client-review-new').getAttribute('aria-current')).toBe('true');
    expect(await page.locator('.client-review-progress-block').count()).toBe(1);
    await page.evaluate(`window.__settle({ ok: false, message: 'The website no longer has a page at /about/ to capture.' })`);
    await expect.poll(() => outcome().innerText()).toContain('no longer has a page at /about/');
    expect(await outcome().getAttribute('class')).toContain('danger');
    await expect.poll(announced).toBe('The website no longer has a page at /about/ to capture.');
    // The pages chosen stay chosen for the next try.
    expect(await pageBox('/about/').isChecked()).toBe(true);
    expect(await rows().count()).toBe(1);
  });

  it('says how far a capture has got and stops it, keeping the rounds captured before (#1413)', async () => {
    await open({ state: business });
    await pageBox('/about/').check();
    await page.getByRole('button', { name: 'Capture 4 pictures' }).click();
    await expect.poll(() => page.evaluate(`window.__calls.at(-1)?.[0]`)).toBe('capture');
    expect(await page.evaluate(`window.__calls.at(-1)[1].routes`)).toEqual(['/', '/about/']);
    const id = await page.evaluate<string>(`window.__calls.at(-1)[1].id`);
    expect(id).toMatch(/\S/);
    const emit = (p: object) => page.evaluate(`window.__emit('review:progress', ${JSON.stringify({ id, ...p })})`);
    const block = page.locator('.client-review-progress-block');
    const heading = block.locator('strong');
    const now = block.locator('.client-review-progress-now').first();
    const bar = page.getByRole('progressbar', { name: 'Capture progress' });
    // The build first, then each picture as it is taken, with the work done so far.
    await expect.poll(() => heading.innerText()).toBe('Building the pages');
    expect(await now.innerText()).toBe('Building the website for this review…');
    await emit({ phase: 'build' });
    expect(await heading.innerText()).toBe('Building the pages');
    await expect.poll(announced).toBe('Building the pages for this review…');
    expect(await cells()).toEqual([
      ['pending', 'pending'],
      ['pending', 'pending']
    ]);
    await emit({ phase: 'capture', done: 0, total: 4, missed: [], route: '/', title: 'Home', label: 'Desktop' });
    await expect.poll(() => heading.innerText()).toBe('Picture 1 of 4');
    expect(await now.innerText()).toBe('Home at Desktop');
    expect(await bar.evaluate((el) => [(el as unknown as Bar).value, (el as unknown as Bar).max])).toEqual([0, 4]);
    expect(await cells()).toEqual([
      ['current', 'pending'],
      ['pending', 'pending']
    ]);
    // A picture a page could not give is shown as not taken as soon as the capture says so (#5931).
    await emit({ phase: 'capture', done: 2, total: 4, missed: [1], route: '/about/', title: 'About', label: 'Desktop' });
    await expect.poll(() => heading.innerText()).toBe('Picture 3 of 4');
    expect(await now.innerText()).toBe('About at Desktop');
    expect(await bar.evaluate((el) => [(el as unknown as Bar).value, (el as unknown as Bar).max])).toEqual([2, 4]);
    expect(await cells()).toEqual([
      ['taken', 'missing'],
      ['current', 'pending']
    ]);
    // Another capture's word, arriving late, is not this one's.
    await page.evaluate(`window.__emit('review:progress', { id: 'earlier', phase: 'saving', done: 4, total: 4, missed: [] })`);
    expect(await heading.innerText()).toBe('Picture 3 of 4');
    // The dialog stays put while it works, but the capture can be stopped.
    expect(await closeButton().isDisabled()).toBe(true);
    expect(await statusText()).toBe('Capturing this round. Escape or Stop capture ends it.');
    const stop = page.getByRole('button', { name: 'Stop capture' });
    await stop.click();
    await expect.poll(() => page.evaluate(`window.__calls.at(-1)`)).toEqual(['stop', id]);
    await expect.poll(statusText).toBe('Stopping the capture…');
    expect(await now.innerText()).toBe('Stopping the capture…');
    const stopping = page.locator('.modal-foot button', { hasText: 'Stopping…' });
    expect(await stopping.getAttribute('aria-disabled')).toBe('true');
    // Asked once, however often it is pressed, or Escape is.
    await stopping.click({ force: true });
    await page.keyboard.press('Escape');
    expect(await page.evaluate(`window.__calls.filter((c) => c[0] === 'stop').length`)).toBe(1);
    expect(await dialog().count()).toBe(1);
    await page.evaluate(
      `window.__settle({ ok: false, stopped: true, message: 'The capture was stopped. No round was kept; the rounds captured before are unchanged.' })`
    );
    // Said as news, not as a failure; the earlier round still there and the dialog free.
    await expect.poll(() => outcome().innerText()).toContain('The capture was stopped.');
    expect(await outcome().getAttribute('class')).toContain('instance');
    expect(await outcome().getAttribute('class')).not.toContain('danger');
    await expect.poll(announced).toBe('The capture was stopped. No round was kept; the rounds captured before are unchanged.');
    expect(await page.getByRole('button', { name: 'Stop capture' }).count()).toBe(0);
    expect(await block.count()).toBe(0);
    // Focus stays on the button pressed, Capture again.
    expect(await active(`el?.textContent.trim()`)).toBe('Capture 4 pictures');
    expect(await rows().count()).toBe(1);
    expect(await rows().first().getAttribute('data-round')).toBe(EARLIER);
    expect(await closeButton().isDisabled()).toBe(false);
    expect(await cells()).toEqual([
      ['planned', 'planned'],
      ['planned', 'planned']
    ]);
    // A late word from the capture that ended changes nothing, then or in the capture after it.
    await emit({ phase: 'capture', done: 3, total: 4, missed: [1], route: '/about/', title: 'About', label: 'Phone' });
    expect(await block.count()).toBe(0);
    await page.getByRole('button', { name: 'Capture 4 pictures' }).click();
    await expect.poll(() => heading.innerText()).toBe('Building the pages');
    await emit({ phase: 'saving', done: 4, total: 4, missed: [] });
    expect(await heading.innerText()).toBe('Building the pages');
    await expect.poll(() => page.evaluate(`window.__calls.filter((c) => c[0] === 'capture').length`)).toBe(2);
    const second = await page.evaluate<string>(`window.__calls.at(-1)[1].id`);
    expect(second).not.toBe(id);
    const emitSecond = (p: object) => page.evaluate(`window.__emit('review:progress', ${JSON.stringify({ id: second, ...p })})`);
    await emitSecond({ phase: 'build' });
    // Every picture tried, one of them not taken: said while the round is kept.
    await emitSecond({ phase: 'saving', done: 4, total: 4, missed: [3] });
    await expect.poll(() => heading.innerText()).toBe('Keeping this round');
    expect(await now.innerText()).toBe('3 of 4 pictures taken; 1 could not be.');
    expect(await cells()).toEqual([
      ['taken', 'taken'],
      ['taken', 'missing']
    ]);
    // The build itself is stopped (#1891), so the capture says it is stopping, not that it waits for the build.
    await page.getByRole('button', { name: 'Stop capture' }).click();
    await expect.poll(statusText).toBe('Stopping the capture…');
  });

  it('uses a round for a new round, choosing a draft it showed again only when it is the same draft (#5931)', async () => {
    const at = (id: string, pageId: string, round: string, widths: string) =>
      `{ ...window.__edition('${id}', '2026-11-21T09:00:00.000Z'), round: '${round}', note: 'Not carried.', routes: [{ route: '/', title: 'Home' }, { route: '/bridge-plan/', title: 'Internal bridge plan', draft: true, pageId: '${pageId}' }], widths: ${widths}, captures: [] }`;
    await open({
      state: draftLinked,
      editions: `[${at('2026-11-21T10-00-00Z-0000aaaa', 'pg_plan', 'Same draft', `[{ label: 'Desktop', width: 1440 }, { label: 'Tablet', width: 834 }]`)}, ${at('2026-11-21T09-00-00Z-0000bbbb', 'pg_gone', 'Another draft', `[{ label: 'Phone', width: 390 }, { label: 'Custom', width: 1100 }]`)}]`
    });
    expect(await rows().count()).toBe(2);
    const width = (name: string) => page.locator('.client-review-width', { hasText: name });
    const custom = page.getByRole('textbox', { name: /^Custom width in pixels/ });
    const reuse = page.getByRole('button', { name: 'Use for a new round' });

    // The draft that round showed is this one, by its ID: chosen again, with the round's widths, not its name or note.
    await rows().nth(0).click();
    await reuse.click();
    expect(await page.locator('.client-review-new').getAttribute('aria-current')).toBe('true');
    expect(await pageBox('/').isChecked()).toBe(true);
    expect(await pageBox('/bridge-plan/').isChecked()).toBe(true);
    expect(await checked()).toBe(2);
    expect(await width('Desktop').getAttribute('aria-pressed')).toBe('true');
    expect(await width('Tablet').getAttribute('aria-pressed')).toBe('true');
    expect(await width('Phone').getAttribute('aria-pressed')).toBe('false');
    expect(await custom.inputValue()).toBe('');
    expect(await page.getByRole('textbox', { name: 'Round name (optional)' }).inputValue()).toBe('');
    expect(await page.getByRole('textbox', { name: 'Note for the reviewer (optional)' }).inputValue()).toBe('');
    expect(await outcome().count()).toBe(0);
    // Focus goes to the pages chosen.
    await expect.poll(() => active(`el?.matches('.client-review-page-list input:checked')`)).toBe(true);
    expect(await capture().getAttribute('aria-disabled')).toBeNull();

    // Another draft stood at that address then (its page's ID is not this draft's): it is left unchosen, and said so.
    await rows().nth(1).click();
    await reuse.click();
    // The round being prepared is asked about first, since the author has changed it.
    const question = page.getByRole('dialog', { name: 'Replace the round you are preparing?' });
    await question.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect.poll(() => question.count()).toBe(0);
    expect(await page.locator('.client-review-new').getAttribute('aria-current')).toBe('true');
    expect(await pageBox('/').isChecked()).toBe(true);
    expect(await pageBox('/bridge-plan/').isChecked()).toBe(false);
    expect(await checked()).toBe(1);
    expect(await width('Phone').getAttribute('aria-pressed')).toBe('true');
    expect(await width('Desktop').getAttribute('aria-pressed')).toBe('false');
    expect(await custom.inputValue()).toBe('1100');
    expect(await outcome().innerText()).toBe(
      '“Internal bridge plan” is a draft that round didn’t show, so it is not chosen. Choose it to show the draft.'
    );
    expect(await outcome().getAttribute('class')).not.toContain('danger');
    // Home still links to the draft, so the round waits until it is chosen: never shown to a client unasked.
    expect(await capture().getAttribute('aria-disabled')).toBe('true');
    expect(await calls()).toEqual([]);
  });
});
