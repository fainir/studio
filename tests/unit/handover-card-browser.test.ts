/**
 * The client handover note in a real browser (#2406, #5930): written in Site settings' Project group (#2897), which
 * marks it seen on this computer so its author is never greeted by it, previewed there as its client will see it, and
 * shown as the welcome card, which leads into editing the home page, offers the AI assistant and Export as optional, and
 * whose link leads back to the note. Each change goes to the project as handover.update, applied here by the engine as
 * main would.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, type ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://handover-card.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { applyOperations } from ${JSON.stringify(resolve('src/pipeline/apply'))};`,
  `import { ProjectSettingsFields } from ${renderer('panels/ProjectSettings')};`,
  `import { HandoverCard, useHandoverWelcome } from ${renderer('components/HandoverCard')};`,
  `import { handoverUnseen } from ${renderer('lib/handover-seen')};`,
  `import { useStore } from ${renderer('store')};`,
  'const state = window.__project;',
  'window.sent = [];',
  'window.__apply = async (batch, opts) => {',
  '  window.sent.push({ operations: batch.operations, label: opts?.label });',
  '  const snap = useStore.getState().snapshot;',
  '  const next = applyOperations(snap.state, batch.operations).state;',
  '  useStore.setState({ snapshot: { ...snap, state: next, revision: snap.revision + 1 } });',
  '  return { ok: true, revision: snap.revision + 1, results: [] };',
  '};',
  "const snapshot = { state, revision: 1, workspaceKey: 'w1' };",
  // As the project arrives, with a dialog up when the test asks for one (Export, chosen while it was on its way).
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'preview', leftTab: 'layers', dockOpen: false, pageId: state.site.homePageId, snapshot, selection: null, rightTab: 'inspect', modal: window.__dialog ? { kind: 'export' } : null, joinOpen: !!window.__join }));",
  // As the editor does: it offers the card, and shows it for its own opening only.
  "const Card = () => { useHandoverWelcome(); const m = useStore((s) => s.modal); const o = useStore((s) => s.snapshot?.workspaceKey); return m?.kind === 'handover' && m.opening === o ? h(HandoverCard) : null; };",
  "flushSync(() => createRoot(document.getElementById('root')).render(h('div', null, h('section', { className: 'site-settings-view' }, h(ProjectSettingsFields)), h(Card))));",
  'window.store = useStore;',
  'window.unseen = () => handoverUnseen(useStore.getState().snapshot.state.handover);'
].join('\n');

const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => (path === 'project.apply' ? window.__apply(...args) : any(''))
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
        name: 'handover-card',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The handover card did not bundle');
  return chunk.code;
}

const NOTE = 'Hi Ana!\nChange the class times on the Classes page.';

describe.skipIf(!browserInstalled)('the client handover note (#2406)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let script: string;
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  afterEach(async () => {
    await page?.context().close();
    expect(errors).toEqual([]);
  });

  async function open(state: ProjectState, opts: { dialog?: boolean } = {}) {
    page = await (await browser.newContext()).newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const project = JSON.stringify(state).replace(/</g, '\\u003c');
    await page.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${BRIDGE}window.__project = ${project};window.__dialog = ${!!opts.dialog};</script><script src="/app.js"></script>`
          })
    );
    await page.goto(`${SITE}/`);
    await page.locator('#project-handover').waitFor();
  }

  const fresh = () => createStarterState('business', 'Harbour Pottery', false);
  const sent = () => page.evaluate<Array<{ operations: Array<Record<string, unknown>>; label: string }>>('window.sent');
  const modal = () => page.evaluate<unknown>('window.store.getState().modal');
  const dialog = () => page.getByRole('dialog');

  const preview = () => page.getByRole('button', { name: 'Preview welcome' });

  it('is written in Site settings’ Project group and never greets its author, who can preview the card', async () => {
    await open(fresh());
    // No note: no card, and Preview welcome waits for something to show.
    expect(await dialog().count()).toBe(0);
    expect(await preview().getAttribute('aria-disabled')).toBe('true');
    // Focusable, so its tooltip can say why; pressing it does nothing.
    await preview().click({ force: true });
    expect(await dialog().count()).toBe(0);
    const field = page.locator('#project-handover');
    await field.fill(NOTE);
    await field.blur();
    await expect.poll(sent).toEqual([{ operations: [{ type: 'handover.update', note: NOTE }], label: 'Edit welcome note' }]);
    // Written here, so seen here: the project opening again on this computer shows no card.
    expect(await page.evaluate('window.unseen()')).toBe(false);
    await preview().click();
    await expect.poll(() => dialog().count()).toBe(1);
    const said = (await dialog().textContent()) ?? '';
    expect(said).toContain('Preview of the welcome your client sees');
    expect(said).toContain('Change the class times on the Classes page.');
    // The optional tiles show as the client sees them, as text that leads nowhere, and the way out is back to the note.
    expect(said).toContain('Export the site');
    expect(
      await dialog()
        .getByRole('button', { name: /Export the site/ })
        .count()
    ).toBe(0);
    await dialog().getByRole('button', { name: 'Back to the note' }).click();
    expect(await modal()).toBeNull();
  });

  it('previews the note as just typed, straight from the field, and never an older one', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    await open(state);
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog().count()).toBe(0);
    const field = page.locator('#project-handover');
    // Typed and previewed at once: leaving the field saves it, and the card waits for that save.
    await field.fill('Hi Ana! The spring timetable is ready.');
    await preview().click();
    await expect.poll(() => dialog().count()).toBe(1);
    expect(await dialog().textContent()).toContain('The spring timetable is ready.');
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog().count()).toBe(0);
    // A note too long to save is never saved, so no card shows the older note in its place.
    const count = (await sent()).length;
    await field.fill('x'.repeat(4001));
    await preview().click();
    await page.waitForTimeout(2300);
    expect(await dialog().count()).toBe(0);
    expect((await sent()).length).toBe(count);
  });

  it('greets whoever opens a project with a note not seen here, once, on the home page with nothing selected', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    await open(state);
    await expect.poll(() => dialog().count()).toBe(1);
    const said = (await dialog().textContent()) ?? '';
    expect(said).toContain('Harbour Pottery');
    expect(said).toContain('Welcome note');
    expect(said).toContain('Hi Ana!');
    expect(said).toContain('To read this again, choose Welcome note at the bottom of the window.');
    // Seen once shown: opening the project again greets no one.
    expect(await page.evaluate('window.unseen()')).toBe(false);
    // Behind it, the editor the client starts in: the home page in Edit, with the pages beside it and the Inspector away.
    expect(
      await page.evaluate('(({ mode, leftTab, dockOpen, selection }) => ({ mode, leftTab, dockOpen, selection }))(window.store.getState())')
    ).toEqual({ mode: 'edit', leftTab: 'pages', dockOpen: false, selection: null });
    await page.getByRole('button', { name: /Set up the AI assistant/ }).click();
    expect(await modal()).toEqual({ kind: 'settings', tab: 'ai' });
    await page.evaluate("window.store.setState({ modal: { kind: 'handover', opening: 'w1', via: 'arrival' } })");
    // No site published: Export the site, at Export files, and no Publish (#3070).
    expect(await page.getByRole('button', { name: /^Publish/ }).count()).toBe(0);
    await page.getByRole('button', { name: /Export the site/ }).click();
    expect(await modal()).toEqual({ kind: 'export', tab: 'files' });
    await page.evaluate("window.store.setState({ modal: { kind: 'handover', opening: 'w1', via: 'arrival' } })");
    await page.getByRole('button', { name: /Start editing/ }).click();
    expect(await modal()).toBeNull();
    expect(await page.evaluate('(({ mode, leftTab, dockOpen }) => ({ mode, leftTab, dockOpen }))(window.store.getState())')).toEqual({
      mode: 'edit',
      leftTab: 'pages',
      dockOpen: false
    });
    // Escape dismisses it too.
    await page.evaluate("window.store.setState({ modal: { kind: 'handover', opening: 'w1', via: 'arrival' } })");
    await expect.poll(() => dialog().count()).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog().count()).toBe(0);
  });

  it('says which parts are safe to change, as the design lock has it', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    await open(state);
    await expect.poll(() => dialog().count()).toBe(1);
    const scope = page.locator('#handover-scope');
    expect(await scope.innerText()).toContain('You can edit the whole site');
    await page.evaluate(
      "window.store.setState((s) => ({ snapshot: { ...s.snapshot, state: { ...s.snapshot.state, manifest: { ...s.snapshot.state.manifest, editingMode: 'content' } } } }))"
    );
    await expect.poll(() => scope.innerText()).toContain('The design is protected.');
    // It describes the dialog, after its subtitle.
    expect(await dialog().getAttribute('aria-describedby')).toContain('handover-scope');
  });

  it('says where the site is published in the app’s own words, and leads to Publish to web, not Export (#3070)', async () => {
    const published = {
      provider: 'netlify' as const,
      kind: 'site' as const,
      siteName: 'harbour-pottery',
      accountName: 'Harbour Team',
      url: 'https://harbour-pottery.netlify.app/'
    };
    const state = { ...fresh(), handover: { schemaVersion: SCHEMA_VERSION, note: NOTE, published } };
    await open(state);
    await expect.poll(() => dialog().count()).toBe(1);
    const where = await page.getByTestId('handover-published').innerText();
    expect(where).toContain('Netlify, account Harbour Team, site harbour-pottery');
    expect(where).toContain('To publish there rather than make a second site, choose Publish, connect Netlify and choose that site.');
    // No menu path the app doesn't have.
    expect(await dialog().textContent()).not.toContain('›');
    expect(await page.getByRole('button', { name: /Export the site/ }).count()).toBe(0);
    const publish = page.getByRole('button', { name: /^Publish/ });
    expect(await publish.innerText()).toMatch(/^Publish\s*To https:\/\/harbour-pottery\.netlify\.app\/$/);
    await publish.click();
    expect(await modal()).toEqual({ kind: 'export', tab: 'publish' });
    // Without an address, it names the site.
    await page.evaluate(
      `window.store.setState((s) => ({ modal: { kind: 'handover', opening: 'w1' }, snapshot: { ...s.snapshot, state: { ...s.snapshot.state, handover: { ...s.snapshot.state.handover, published: { provider: 'netlify', kind: 'site', siteName: 'harbour-pottery' } } } } }))`
    );
    expect(await page.getByRole('button', { name: /^Publish/ }).innerText()).toMatch(/^Publish\s*To harbour-pottery$/);
    // A web server is not connected but entered.
    await page.evaluate(
      `window.store.setState((s) => ({ snapshot: { ...s.snapshot, state: { ...s.snapshot.state, handover: { ...s.snapshot.state.handover, published: { provider: 'web-server', kind: 'folder', siteName: 'deploy@books.example:public_html' } } } } }))`
    );
    expect(await page.getByTestId('handover-published').innerText()).toContain(
      'To publish there, choose Publish, then Web server, and enter that server’s details.'
    );
    // Opened read-only, it waits, as Export does.
    await page.evaluate(
      "window.store.setState((s) => ({ snapshot: { ...s.snapshot, readOnly: { reason: 'Another window has this project open.', canUnlock: false } } }))"
    );
    expect(await page.getByRole('button', { name: /^Publish/ }).isDisabled()).toBe(true);
  });

  it('leads from the card back to the note, in Site settings’ Project group (#2897)', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    await open(state);
    await expect.poll(() => dialog().count()).toBe(1);
    await page.getByRole('button', { name: 'View in Site settings' }).click();
    expect(await modal()).toBeNull();
    expect(await page.evaluate<string | null>('window.store.getState().leftTab')).toBe('site');
    await expect.poll(() => page.evaluate<string | undefined>('document.activeElement?.id')).toBe('project-handover');
  });

  it('waits for a dialog up as the project arrives, then greets, and only once for the opening', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    await open(state, { dialog: true });
    expect(await modal()).toEqual({ kind: 'export' });
    expect(await page.evaluate('window.unseen()')).toBe(true);
    await page.evaluate('window.store.setState({ modal: null })');
    await expect.poll(() => dialog().count()).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog().count()).toBe(0);
    // Another dialog opening and closing later brings no second greeting.
    await page.evaluate("window.store.setState({ modal: { kind: 'export' } })");
    await page.evaluate('window.store.setState({ modal: null })');
    expect(await dialog().count()).toBe(0);
  });

  it('says a project opened read-only is for reading, keeps Export from it, and leaves the note and AI settings within reach', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    await open(state);
    await page.evaluate(
      "window.store.setState((s) => ({ snapshot: { ...s.snapshot, readOnly: { reason: 'Another window has this project open.', canUnlock: false } } }))"
    );
    expect(await page.locator('#handover-scope').innerText()).toContain('Open to read only. Another window has this project open.');
    // Nothing to start editing: Done is the way on.
    expect(await page.getByRole('button', { name: /Start editing/ }).count()).toBe(0);
    expect(await page.getByRole('button', { name: /Export the site/ }).isDisabled()).toBe(true);
    expect(await page.getByRole('button', { name: /Set up the AI assistant/ }).isDisabled()).toBe(false);
    expect(await dialog().textContent()).toContain('Hi Ana!');
    await page.getByRole('button', { name: 'Done' }).click();
    expect(await modal()).toBeNull();
  });

  it('waits for Join live session to close before greeting', async () => {
    const state = applyOperations(fresh(), [{ type: 'handover.update', note: NOTE }]).state;
    page = await (await browser.newContext()).newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const project = JSON.stringify(state).replace(/</g, '\\u003c');
    await page.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${BRIDGE}window.__project = ${project};window.__dialog = false;</script><script>window.__join = true;</script><script src="/app.js"></script>`
          })
    );
    await page.goto(`${SITE}/`);
    await page.locator('#project-handover').waitFor();
    expect(await dialog().count()).toBe(0);
    expect(await page.evaluate('window.unseen()')).toBe(true);
    await page.evaluate('window.store.setState({ joinOpen: false })');
    await expect.poll(() => dialog().count()).toBe(1);
  });
});
