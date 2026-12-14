/**
 * A Calendly address in an Embed block offers Calendly's settings in the Inspector (#5780), each written into the
 * address as one edit, and pasted widget code is kept as the link it names. The real Inspector and store run in a real
 * browser, over a project the engine made; the bridge records the edits it sends.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { listThemes } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://inspector-calendly.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { Inspector } from ${renderer('panels/Inspector')};`,
  `import { useStore } from ${renderer('store')};`,
  `import { registerPacks } from ${JSON.stringify(resolve('src/catalogue/index'))};`,
  'window.packs = (list) => registerPacks(list);',
  "const root = createRoot(document.getElementById('root'));",
  'window.show = (state, patch) => {',
  "  flushSync(() => useStore.setState({ snapshot: { workspaceKey: 'w', revision: 1, state }, pageId: state.site.homePageId, selection: null, leftTab: null, mode: 'edit', post: null, postPreviewAt: null, seoSubject: null, ...patch }));",
  "  flushSync(() => root.render(h('div', { id: 'dock-panel-inspect' }, h(Inspector))));",
  '};'
].join('\n');

/** The preload bridge: every call answers nothing, and each batch of edits sent to the project is recorded. */
const BRIDGE = `
  window.sent = [];
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => {
      if (path === 'project.apply') {
        window.sent.push({ ...args[0], opts: args[1] });
        // Held, as a save on its way is, until the test lets it go.
        if (window.held) return new Promise((done) => window.held.push(() => done(any(''))));
      }
      return any('');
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
        name: 'inspector-calendly',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The Inspector did not bundle');
  return chunk.code;
}

/** A Compact embed placed on Home with the given address. */
function project(url: string) {
  const s0 = createStarterState('business', 'Kloof', false);
  const home = s0.site.homePageId;
  const owner = { kind: 'page' as const, id: home };
  const r = applyOperations(s0, [{ type: 'node.insert', owner, componentId: 'block.embed', index: 0, props: { url, title: 'Book' } }]);
  return { state: r.state as ProjectState, owner, nodeId: r.results[0].nodeId as string };
}

const LINK = 'https://calendly.com/harbour/consultation';

describe.skipIf(!browserInstalled)('Calendly’s settings in the Inspector (#5780)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 800, height: 900 } });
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
    await page.evaluate((list) => (globalThis as unknown as { packs: (l: unknown) => void }).packs(list), listThemes() as unknown);
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  const show = async ({ state, owner, nodeId }: ReturnType<typeof project>) => {
    const selection = { owner, instancePath: [], nodeId };
    await page.evaluate(([st, sel]) => (globalThis as unknown as { show: (a: unknown, b: unknown) => void }).show(st, { selection: sel }), [
      state,
      selection
    ] as const);
    await page
      .getByRole('textbox', { name: /address/i })
      .first()
      .waitFor();
  };
  const sent = () =>
    page.evaluate(() => (globalThis as unknown as { sent: Array<{ operations: unknown[] }> }).sent.flatMap((b) => b.operations));
  const set = (placed: ReturnType<typeof project>, value: string) => ({
    type: 'instance.setProp',
    owner: placed.owner,
    nodeId: placed.nodeId,
    prop: 'url',
    value
  });

  it('writes the cookie banner switch, off until pressed, into the address', async () => {
    const placed = project(LINK);
    await show(placed);
    const banner = page.getByRole('switch', { name: 'Hide Calendly’s cookie banner' });
    expect(await banner.isChecked()).toBe(false);
    await banner.click();
    await expect.poll(sent).toEqual([set(placed, `${LINK}?hide_gdpr_banner=1`)]);
  });

  it('keeps a color that is none in its field, and writes one that is into the address', async () => {
    const placed = project(LINK);
    await show(placed);
    const color = page.getByRole('textbox', { name: 'Text color' });
    await color.fill('red');
    await color.press('Enter');
    await page.getByText('Type a color as six hex digits, such as 1a7f64.').waitFor();
    expect(await sent()).toEqual([]);
    await color.fill('#1A7F64');
    await color.press('Enter');
    await expect.poll(sent).toEqual([set(placed, `${LINK}?text_color=1a7f64`)]);
  });

  it('keeps both of two changes made before the first is saved', async () => {
    const placed = project(LINK);
    await show(placed);
    await page.evaluate(() => ((globalThis as unknown as { held: unknown[] }).held = []));
    await page.getByRole('switch', { name: 'Hide Calendly’s cookie banner' }).click();
    await page.getByRole('switch', { name: 'Hide event details' }).click();
    // Let each save go in turn: the second is only sent once the first is answered.
    await expect
      .poll(async () => {
        await page.evaluate(() => (globalThis as unknown as { held: Array<() => void> }).held.splice(0).forEach((done) => done()));
        return (await sent()).length;
      })
      .toBe(2);
    expect((await sent())[1]).toEqual(set(placed, `${LINK}?hide_event_type_details=1&hide_gdpr_banner=1`));
  });

  it('builds on the address the project now holds, not on a save of another still on its way', async () => {
    const placed = project(LINK);
    await show(placed);
    await page.evaluate(() => ((globalThis as unknown as { held: unknown[] }).held = []));
    const banner = page.getByRole('switch', { name: 'Hide Calendly’s cookie banner' });
    await banner.click();
    const other = 'https://calendly.com/harbour/follow-up';
    const node = placed.state.pages[placed.owner.id].nodes[placed.nodeId] as { props: Record<string, unknown> };
    node.props.url = other;
    await show(placed);
    await banner.click();
    await expect
      .poll(async () => {
        await page.evaluate(() => (globalThis as unknown as { held: Array<() => void> }).held.splice(0).forEach((done) => done()));
        return (await sent()).length;
      })
      .toBe(2);
    expect((await sent())[1]).toEqual(set(placed, `${other}?hide_gdpr_banner=1`));
  });

  it('keeps a typed scheme-less address as the full link', async () => {
    const placed = project('');
    await show(placed);
    const address = page.getByRole('textbox', { name: /address/i }).first();
    await address.fill('calendly.com/harbour/consultation');
    await address.blur();
    await expect.poll(sent).toEqual([set(placed, LINK)]);
  });

  it('keeps pasted widget code as the link it names', async () => {
    const placed = project('');
    await show(placed);
    const address = page.getByRole('textbox', { name: /address/i }).first();
    await address.fill(
      `<div class="calendly-inline-widget" data-url="${LINK}"></div><script src="https://assets.calendly.com/assets/external/widget.js" async></script>`
    );
    await address.blur();
    await expect.poll(sent).toEqual([set(placed, LINK)]);
  });

  it('offers nothing for another service, or in Content mode', async () => {
    await show(project('https://cal.com/harbour'));
    expect(await page.getByRole('switch', { name: 'Hide Calendly’s cookie banner' }).count()).toBe(0);
    const content = project(LINK);
    await show({ ...content, state: { ...content.state, manifest: { ...content.state.manifest, editingMode: 'content' } } });
    expect(await page.getByRole('switch', { name: 'Hide Calendly’s cookie banner' }).count()).toBe(0);
    expect(await page.getByRole('textbox', { name: 'Text color' }).count()).toBe(0);
  });
});
