/**
 * A Cal.com booking link in an Embed block offers Cal.com's settings in the Inspector (#5782), each written into the
 * address as one edit, and pasted inline embed code is kept as the link it names with the settings it gives. The real
 * Inspector and store run in a real browser, over a project the engine made; the bridge records the edits it sends.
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
const SITE = 'http://inspector-calcom.test';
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

/**
 * The preload bridge: every call answers nothing, and each batch of edits sent to the project is recorded and answered
 * as saved, though the project the Inspector shows is never sent back changed.
 */
const BRIDGE = `
  window.sent = [];
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => {
      if (path === 'project.apply') {
        window.sent.push({ ...args[0], opts: args[1] });
        const saved = { ok: true, revision: 1 + window.sent.length, results: [] };
        // Held, as a save on its way is, until the test lets it go.
        if (window.held) return new Promise((done) => window.held.push(() => done(saved)));
        return Promise.resolve(saved);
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
        name: 'inspector-calcom',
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

const LINK = 'https://app.cal.com/harbour/intro';
/** Cal.com's inline embed code as its Embed dialog gives it. */
const CODE = `<!-- Cal inline embed code begins -->
<div style="width:100%;height:100%;overflow:scroll" id="my-cal-inline-intro"></div>
<script type="text/javascript">
  (function (C, A, L) { let p = function (a, ar) { a.q.push(ar); }; let d = C.document; C.Cal = C.Cal || function () { let cal = C.Cal; let ar = arguments; if (!cal.loaded) { cal.ns = {}; cal.q = cal.q || []; d.head.appendChild(d.createElement("script")).src = A; cal.loaded = true; } if (ar[0] === L) { const api = function () { p(api, arguments); }; const namespace = ar[1]; api.q = api.q || []; if(typeof namespace === "string"){cal.ns[namespace] = cal.ns[namespace] || api;p(cal.ns[namespace], ar);p(cal, ["initNamespace", namespace]);} else p(cal, ar); return;} p(cal, ar); }; })(window, "https://app.cal.com/embed/embed.js", "init");
Cal("init", "intro", {origin:"https://cal.com"});
  Cal.ns.intro("inline", {
    elementOrSelector:"#my-cal-inline-intro",
    config: {"layout":"month_view","useSlotsViewOnSmallScreen":"true"},
    calLink: "harbour/intro",
  });
  Cal.ns.intro("ui", {"theme":"dark","hideEventTypeDetails":true,"layout":"week_view"});
  </script>
  <!-- Cal inline embed code ends -->`;

describe.skipIf(!browserInstalled)('Cal.com’s settings in the Inspector (#5782)', { timeout: 30_000 }, () => {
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

  const release = () =>
    page.evaluate(() => (globalThis as unknown as { held: Array<() => void> }).held.splice(0).forEach((done) => done()));

  it('writes the theme and layout chosen into the address, and clears one back to Cal.com’s own', async () => {
    // The bridge never sends the saved address back: each change builds on the last until the project's copy has it.
    const placed = project(`${LINK}?layout=week_view`);
    await show(placed);
    const theme = page.getByRole('combobox', { name: 'Theme' });
    const layout = page.getByRole('combobox', { name: 'Layout' });
    expect(await layout.inputValue()).toBe('week_view');
    await theme.selectOption('dark');
    await expect.poll(sent).toEqual([set(placed, `${LINK}?theme=dark&layout=week_view`)]);
    expect(await theme.inputValue()).toBe('dark');
    await layout.selectOption('column_view');
    await expect.poll(async () => (await sent()).at(-1)).toEqual(set(placed, `${LINK}?theme=dark&layout=column_view`));
    expect(await layout.inputValue()).toBe('column_view');
    await layout.selectOption('');
    await expect.poll(async () => (await sent()).at(-1)).toEqual(set(placed, `${LINK}?theme=dark`));
    expect(await theme.inputValue()).toBe('dark');
  });

  it('writes the event details switch into the address, and offers it only for an event', async () => {
    const placed = project(LINK);
    await show(placed);
    const details = page.getByRole('switch', { name: 'Hide event details' });
    expect(await details.isChecked()).toBe(false);
    await details.click();
    await expect.poll(sent).toEqual([set(placed, `${LINK}?hideEventTypeDetails=true`)]);
    // A person's or a team's page lists their events: there are no details to leave out.
    for (const profile of ['https://app.cal.com/harbour', 'https://app.cal.com/team/harbour']) {
      await show(project(profile));
      await page.getByRole('combobox', { name: 'Theme' }).waitFor();
      expect(await page.getByRole('switch', { name: 'Hide event details' }).count()).toBe(0);
    }
  });

  it('keeps both of two changes made before the first is saved', async () => {
    const placed = project(LINK);
    await show(placed);
    await page.evaluate(() => ((globalThis as unknown as { held: unknown[] }).held = []));
    await page.getByRole('combobox', { name: 'Theme' }).selectOption('light');
    await page.getByRole('switch', { name: 'Hide event details' }).click();
    // Let each save go in turn: the second is only sent once the first is answered.
    await expect
      .poll(async () => {
        await release();
        return (await sent()).length;
      })
      .toBe(2);
    expect((await sent())[1]).toEqual(set(placed, `${LINK}?theme=light&hideEventTypeDetails=true`));
  });

  it('turns the switch back off when it is pressed twice before the first save is answered', async () => {
    const placed = project(LINK);
    await show(placed);
    await page.evaluate(() => ((globalThis as unknown as { held: unknown[] }).held = []));
    const details = page.getByRole('switch', { name: 'Hide event details' });
    await details.click();
    await expect.poll(() => details.isChecked()).toBe(true);
    await details.click();
    await expect.poll(() => details.isChecked()).toBe(false);
    await expect
      .poll(async () => {
        await release();
        return (await sent()).length;
      })
      .toBe(2);
    expect(await sent()).toEqual([set(placed, `${LINK}?hideEventTypeDetails=true`), set(placed, LINK)]);
  });

  it('keeps showing the last choice while the project passes through earlier ones', async () => {
    const placed = project(LINK);
    await show(placed);
    await page.evaluate(() => ((globalThis as unknown as { held: unknown[] }).held = []));
    const theme = page.getByRole('combobox', { name: 'Theme' });
    for (const choice of ['dark', 'light', 'dark']) {
      await theme.selectOption(choice);
      await expect.poll(() => theme.inputValue()).toBe(choice);
    }
    // The project's copy shows the first save, then the second, while the last is still on its way.
    for (const saved of [`${LINK}?theme=dark`, `${LINK}?theme=light`]) {
      const next = applyOperations(placed.state, [set(placed, saved) as never]).state as ProjectState;
      await show({ ...placed, state: next });
      expect(await theme.inputValue()).toBe('dark');
    }
    await expect
      .poll(async () => {
        await release();
        return (await sent()).length;
      })
      .toBe(3);
    await page.getByRole('combobox', { name: 'Layout' }).selectOption('week_view');
    await expect.poll(async () => (await sent()).at(-1)).toEqual(set(placed, `${LINK}?theme=dark&layout=week_view`));
  });

  it('keeps a cal.com link as the address its frame loads from', async () => {
    const placed = project('');
    await show(placed);
    const address = page.getByRole('textbox', { name: /address/i }).first();
    await address.fill('cal.com/harbour/intro?theme=dark&utm_source=site');
    await address.blur();
    await expect.poll(sent).toEqual([set(placed, `${LINK}?theme=dark`)]);
  });

  it('keeps pasted inline embed code as the link it names, with the settings it gives', async () => {
    const placed = project('');
    await show(placed);
    const address = page.getByRole('textbox', { name: /address/i }).first();
    await address.fill(CODE);
    await address.blur();
    await expect.poll(sent).toEqual([set(placed, `${LINK}?theme=dark&layout=week_view&hideEventTypeDetails=true`)]);
  });

  it('offers nothing for another service, or in Content mode', async () => {
    await show(project('https://calendly.com/harbour/consultation'));
    expect(await page.getByRole('combobox', { name: 'Theme' }).count()).toBe(0);
    const content = project(LINK);
    await show({ ...content, state: { ...content.state, manifest: { ...content.state.manifest, editingMode: 'content' } } });
    expect(await page.getByRole('combobox', { name: 'Layout' }).count()).toBe(0);
    expect(await page.getByRole('switch', { name: 'Hide event details' }).count()).toBe(0);
  });
});
