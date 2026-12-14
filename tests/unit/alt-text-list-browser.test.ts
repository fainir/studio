/**
 * The alt text list (#4143), in a real browser: opened at the images with no alt text, as Project health opens it; an
 * image given words there sends one edit made on the project as shown, stays in the narrowed list as saved once the
 * project comes back with them while the next image with none opens to be described (#5908), and reads its new words
 * under All images. Escape leaves the editor, not the dialog; an edit the
 * filter hides is kept, draft and all; and words for an image changed meanwhile are never saved on it unseen.
 */
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { GraphNode, ImageValue, InstanceNode, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { planAltText } from '@shared/find-content';
import { altName, altRows } from '../../src/renderer/src/lib/alt-text-list';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://alt-text-list.test';
const src = (path: string) => JSON.stringify(resolve('src', path));
const HERO = 'A bright living room with oak furniture and linen curtains';
const WORDS = 'Our Leeds workshop with oak shelves';

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { AltTextModal } from ${src('renderer/src/panels/AltTextList')};`,
  `import { useStore } from ${src('renderer/src/store')};`,
  "const snapshot = (state, revision) => ({ workspaceKey: 'w', dir: '/project', state, revision, history: { canUndo: false, canRedo: false, entries: [] }, diagnostics: [], recoveryNotes: [], aiBusy: false, assetUsage: {}, missingAssets: [], conflicts: [], localState: {}, recentExports: [], runtime: { state: 'stopped' } });",
  'window.so = {',
  '  mount: (state) => {',
  "    flushSync(() => useStore.setState({ screen: 'editor', snapshot: snapshot(state, 1), pageId: state.site.homePageId, modal: { kind: 'alt-text', missing: true } }));",
  "    const root = createRoot(document.getElementById('root'));",
  '    flushSync(() => root.render(h(() => (useStore((s) => s.modal?.kind) === "alt-text" ? h(AltTextModal, { missing: true }) : null))));',
  '  },',
  '  receive: (state, revision) => flushSync(() => useStore.setState({ snapshot: snapshot(state, revision) })),',
  '  modal: () => useStore.getState().modal,',
  '};'
].join('\n');

/** Every call to main answers nothing, but an edit, which is recorded with its revision and answered as applied. */
const BRIDGE = `
  window.applied = [];
  window.revisions = [];
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => {
      if (path === 'project.apply') {
        window.applied.push(args[0].operations);
        window.revisions.push(args[0].expectedRevision);
        const done = { ok: true, revision: 2, results: [] };
        return window.holdApply ? new Promise((resolve) => { window.releaseApply = () => resolve(done); }) : Promise.resolve(done);
      }
      return path === 'on' ? () => {} : Promise.resolve(undefined);
    }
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
        name: 'alt-text-list',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The alt text list did not bundle');
  return chunk.code;
}

/** The Business starter, with its sample pictures, and its home hero's words gone. */
function project(): { state: ProjectState; heroId: string } {
  const state = createStarterState('business', 'Test Studio', true);
  const home = state.pages[state.site.homePageId];
  const hero = Object.values(home.nodes).find(
    (n): n is InstanceNode => n.kind === 'instance' && (n.props.image as ImageValue | undefined)?.alt === HERO
  )!;
  hero.props.image = { ...(hero.props.image as ImageValue), alt: '' };
  // And a picture after it with no words either, for the list to carry on to.
  const asset = (hero.props.image as ImageValue).assetId!;
  home.nodes.n_pic = { id: 'n_pic', kind: 'image', image: { assetId: asset, alt: '' } } as GraphNode;
  home.rootIds.push('n_pic');
  return { state, heroId: hero.id };
}

describe.skipIf(!browserInstalled)('the alt text list, in a browser (#4143)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  const open = async (state: ProjectState) => {
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    page = await context.newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
      if (path === '/') {
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${BRIDGE}</script><script src="/app.js"></script></body>`
        });
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(`${SITE}/`);
    await page.evaluate((x) => (globalThis as unknown as { so: { mount(s: unknown): void } }).so.mount(x), state as unknown);
  };
  const receive = (s: ProjectState, revision: number) =>
    page.evaluate(([x, r]) => (globalThis as unknown as { so: { receive(s: unknown, r: unknown): void } }).so.receive(x, r), [
      s,
      revision
    ] as unknown[]);
  const applied = () => page.evaluate<EditOperation[][]>('window.applied');
  const row = (heroId: string) => page.locator(`[data-row*=${JSON.stringify(heroId)}][data-row*='"alt"']`).first();
  /** The hero's picture as the list names it. */
  const heroName = (state: ProjectState, heroId: string) =>
    altName(
      state,
      altRows(state).find((r) => r.field.nodeId === heroId)!
    );

  it('opens at the images without alt text, saves new words as one edit, keeps the image there as saved, and opens the next', async () => {
    const { state, heroId } = project();
    const name = heroName(state, heroId);
    await open(state);
    const dialog = page.getByRole('dialog', { name: 'Alt text' });
    await dialog.waitFor();
    expect(await page.getByRole('radio', { name: /No alt text/ }).getAttribute('aria-checked')).toBe('true');
    const missing = altRows(state).filter((r) => r.status === 'none');
    expect(await page.locator('.alt-list-row').count()).toBe(missing.length);
    expect(await page.locator('.alt-list-row[data-status="none"]').count()).toBe(missing.length);
    const hero = row(heroId);
    expect(await hero.locator('.alt-list-state').textContent()).toBe('No alt text');

    await hero.getByRole('button', { name: `Edit the alt text of ${name} in` }).click();
    const field = page.getByLabel(`Alt text of ${name} on Home`, { exact: true });
    // The field takes the focus, ready to type.
    expect(await page.evaluate('document.activeElement?.id')).toBe(await field.getAttribute('id'));
    await field.fill(WORDS);
    await field.press('Enter');
    const heroField = altRows(state).find((r) => r.field.nodeId === heroId && r.status === 'none')!.field;
    const ops = planAltText(state, heroField, WORDS).operations;
    await expect.poll(applied).toEqual([ops]);
    // Made only on the project as the list showed it.
    expect(await page.evaluate('window.revisions')).toEqual([1]);

    // Back from main with the words: the image stays in the narrowed list, saved, to be checked, and the next image
    // without words opens to be described, its field taking the keyboard.
    const after = applyOperations(state, ops).state;
    await receive(after, 2);
    await expect.poll(() => hero.locator('.badge').textContent()).toBe('Saved');
    expect(await page.locator('.alt-list-row').count()).toBe(missing.length);
    expect(missing.length).toBeGreaterThan(1);
    await expect.poll(() => page.evaluate('document.activeElement?.tagName')).toBe('TEXTAREA');
    expect(await page.evaluate(`document.activeElement?.closest('.alt-list-row')?.dataset.status`)).toBe('none');
    expect(await page.locator('.alt-list-summary').first().textContent()).toContain('1 described in this review.');

    // Under All images it reads its new words.
    await page.getByRole('radio', { name: /All images/ }).click();
    expect(await row(heroId).locator('.alt-list-words').textContent()).toBe(WORDS);
    expect(await page.locator('.alt-list-row').count()).toBe(altRows(after).length);
  });

  it('holds the filter while a save is in flight', async () => {
    const { state } = project();
    await open(state);
    await page.getByRole('radio', { name: /All images/ }).click();
    const described = page.locator('.alt-list-row[data-status="described"]').first();
    await described.getByRole('button', { name: /^Edit the alt text/ }).click();
    await page.locator('.alt-write textarea').fill(WORDS);
    await page.evaluate('window.holdApply = true');
    await page.locator('.alt-write').getByRole('button', { name: 'Save' }).click();
    await page.waitForFunction('window.applied.length === 1');
    await page.getByRole('radio', { name: /No alt text/ }).click();
    expect(await page.getByRole('radio', { name: /All images/ }).getAttribute('aria-checked')).toBe('true');
    await page.evaluate('window.releaseApply()');
  });

  it('shows a picture replaced while its editor is open as it is now rather than save the old words on it', async () => {
    const { state, heroId } = project();
    await open(state);
    await page.getByRole('radio', { name: /All images/ }).click();
    await row(heroId)
      .getByRole('button', { name: /^Edit the alt text/ })
      .click();
    await page.getByLabel(`Alt text of ${heroName(state, heroId)} on Home`, { exact: true }).fill(WORDS);
    // Replace file keeps the image's id and words and changes the file.
    const theirs = structuredClone(state);
    const hero = theirs.pages[theirs.site.homePageId].nodes[heroId] as InstanceNode;
    const a = theirs.assets.assets[(hero.props.image as ImageValue).assetId!];
    a.hash = 'b'.repeat(64);
    await receive(theirs, 2);
    await row(heroId).getByRole('button', { name: 'Save' }).click();
    expect(await page.getByRole('alert').textContent()).toContain('This image changed while you were editing');
    expect(await applied()).toEqual([]);
  });

  it('leaves the editor on Escape and keeps the dialog open, and saves nothing for empty words', async () => {
    const { state, heroId } = project();
    await open(state);
    const hero = row(heroId);
    const field = page.getByLabel(`Alt text of ${heroName(state, heroId)} on Home`, { exact: true });
    // From the field as it opens, and from its Cancel button.
    await hero.getByRole('button', { name: /^Edit the alt text/ }).click();
    await field.press('Escape');
    await expect.poll(() => field.count()).toBe(0);
    await hero.getByRole('button', { name: /^Edit the alt text/ }).click();
    await hero.getByRole('button', { name: 'Cancel' }).focus();
    await page.keyboard.press('Escape');
    await expect.poll(() => field.count()).toBe(0);
    expect(await page.evaluate('so.modal()?.kind')).toBe('alt-text');
    await hero.getByRole('button', { name: /^Edit the alt text/ }).click();
    await field.fill('   ');
    await field.press('Enter');
    expect(await page.getByRole('alert').textContent()).toBe('Write what the picture shows, or use Show on page to mark it decorative.');
    await field.press('Escape');
    await expect.poll(() => field.count()).toBe(0);
    expect(await page.evaluate('so.modal()?.kind')).toBe('alt-text');
    expect(await applied()).toEqual([]);
    // Focus is back on the row's Edit.
    expect(await page.evaluate('document.activeElement?.textContent')).toBe('Edit');
  });

  it('keeps an edit the filter hides, with what was typed, and shows an image changed meanwhile as it is now rather than save over it', async () => {
    const { state, heroId } = project();
    await open(state);
    await page.getByRole('radio', { name: /All images/ }).click();
    const described = page.locator('.alt-list-row[data-status="described"]').first();
    await described.getByRole('button', { name: /^Edit the alt text/ }).click();
    const typed = page.locator('.alt-write textarea');
    await typed.fill(WORDS);
    await page.getByRole('radio', { name: /No alt text/ }).click();
    expect(await page.locator('.alt-write').count()).toBe(0);
    // The draft is not dropped: another image can't be opened over it, and the way back is offered (#5726).
    expect(
      await row(heroId)
        .getByRole('button', { name: /^Edit the alt text/ })
        .isEnabled()
    ).toBe(false);
    await page.getByRole('button', { name: 'Show all images' }).click();
    expect(await typed.inputValue()).toBe(WORDS);
    // Cancel still leaves it.
    await page.locator('.alt-write').getByRole('button', { name: 'Cancel' }).click();
    expect(await page.locator('.alt-write').count()).toBe(0);
    expect(
      await row(heroId)
        .getByRole('button', { name: /^Edit the alt text/ })
        .isEnabled()
    ).toBe(true);

    // Under All images, the hero is given words elsewhere while its editor is open.
    await page.getByRole('radio', { name: /All images/ }).click();
    await row(heroId)
      .getByRole('button', { name: /^Edit the alt text/ })
      .click();
    const field = page.getByLabel(`Alt text of ${heroName(state, heroId)} on Home`, { exact: true });
    await field.fill(WORDS);
    const theirs = structuredClone(state);
    const hero = theirs.pages[theirs.site.homePageId].nodes[heroId] as InstanceNode;
    hero.props.image = { ...(hero.props.image as ImageValue), alt: 'Words from the other window' };
    await receive(theirs, 2);
    // Saved with the button, which the refusal gives the field's focus back from.
    await row(heroId).getByRole('button', { name: 'Save' }).click();
    expect(await page.getByRole('alert').textContent()).toBe(
      'This image changed while you were editing, so its words are shown as they are now. Change them, then save again.'
    );
    expect(await field.inputValue()).toBe('Words from the other window');
    expect(await applied()).toEqual([]);
    // The field has focus back, to change them.
    expect(await page.evaluate('document.activeElement?.tagName')).toBe('TEXTAREA');
  });
});
