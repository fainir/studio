/**
 * "Go to field" from another page (#5884). A text field sits in wrappers with no box of their own, so the Inspector had
 * nothing to scroll to: the field took focus below the visible part, and typing changed words the author could not see.
 * The real Inspector runs in Chromium, and the jump is the one Sample content makes.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import type { InstanceNode } from '@shared/types';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://inspector-field-reveal.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { Inspector } from ${renderer('panels/Inspector')};`,
  `import { openEditorDestination } from ${renderer('lib/open-destination')};`,
  `import { useStore } from ${renderer('store')};`,
  'const snapshot = { state: window.__project, revision: 1, workspaceKey: "w1", conflicts: [], recentExports: [], savedCopies: [], assetUsage: {}, diagnostics: [] };',
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', pageId: window.__project.site.homePageId, snapshot }));",
  "flushSync(() => createRoot(document.getElementById('dock-panel-inspect')).render(h(Inspector)));",
  'window.__go = (dest) => openEditorDestination(dest);',
  'window.__page = () => useStore.getState().pageId;',
  'window.__asked = () => !!useStore.getState().inspectorFocus;'
].join('\n');

/** The preload bridge: every call answers nothing. */
const BRIDGE = `
  const any = () => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any()),
    apply: () => any()
  });
  window.builder = any();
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
        name: 'inspector-field-reveal',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('The Inspector did not bundle');
  return {
    script: chunk.code,
    styles: files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n')
  };
}

describe.skipIf(!browserInstalled)('Go to field, in the Inspector (#5884)', { timeout: 60_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  let page: Page;
  let errors: string[];
  const state = createStarterState('business', 'Test Studio', false);
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

  /** The first placement of a theme component on a page other than, or on, Home. */
  const placed = (componentId: string, home: boolean) => {
    for (const p of Object.values(state.pages)) {
      if ((p.id === state.site.homePageId) !== home) continue;
      const node = Object.values(p.nodes).find(
        (n): n is InstanceNode => n.kind === 'instance' && state.components[n.definitionId]?.componentId === componentId
      );
      if (node) return { owner: { kind: 'page', id: p.id }, nodeId: node.id, node };
    }
    throw new Error(`No ${componentId} on ${home ? 'Home' : 'another page'}`);
  };
  const field = (at: ReturnType<typeof placed>, prop: string, more: object = {}) => ({
    kind: 'prop',
    owner: at.owner,
    nodeId: at.nodeId,
    prop,
    ...more
  });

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

  const open = async (height: number) => {
    page = await (await browser.newContext({ viewport: { width: 340, height } })).newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"><div id="dock-panel-inspect" class="dock-panel" style="display:flex;flex-direction:column;height:100vh"></div></div><script>${BRIDGE}window.__project = ${json(state)};</script><script src="/app.js"></script>`
      });
    });
    await page.goto(`${SITE}/`);
    await page.locator('#dock-panel-inspect .panel-body').waitFor();
  };

  type Landing = { label: string; labelShown: boolean; lineShown: boolean; scrolled: number; ringed: boolean };
  /** Once the Inspector is at rest: what shows of the field with focus, clear of the header and row head stuck over it. */
  const look = () =>
    page.evaluate<Landing>(`(async () => {
      const ringed = !!document.activeElement.closest('.field-located');
      const body = document.activeElement.closest('.panel-body');
      for (let top = -1, still = 0, n = 0; still < 20 && n < 300; n++) {
        still = body.scrollTop === top ? still + 1 : 0;
        top = body.scrollTop;
        await new Promise(requestAnimationFrame);
      }
      const control = document.activeElement;
      const label = control.labels?.[0] ?? control.closest('[data-field]').querySelector('.insp-group-title, .field-label');
      const row = control.closest('.list-editor-item')?.querySelector('.list-editor-head');
      const from = Math.max(body.querySelector('.insp-head').getBoundingClientRect().bottom, row?.getBoundingClientRect().bottom ?? 0);
      const to = body.getBoundingClientRect().bottom;
      const shows = (a, b) => a >= from && b <= to;
      const l = label?.getBoundingClientRect();
      const c = control.getBoundingClientRect();
      return {
        label: label?.textContent.trim() ?? '',
        labelShown: !!l && shows(l.top, l.bottom),
        lineShown: shows(c.top, Math.min(c.bottom, c.top + 30)),
        scrolled: body.scrollTop,
        ringed
      };
    })()`);
  /** Go to a field, and wait for it to take focus. Nothing is typed, clicked or scrolled. */
  const ask = async (dest: ReturnType<typeof field>) => {
    await page.evaluate(`window.__go(${json(dest)})`);
    await page.waitForFunction(`document.activeElement?.closest('[data-field="${dest.prop}"]') && !window.__asked()`);
  };
  const go = async (dest: ReturnType<typeof field>) => {
    await ask(dest);
    return look();
  };

  for (const height of [776, 420])
    it(`shows the field with its label, then another page's, in an Inspector ${height}px tall`, async () => {
      await open(height);
      const hero = placed('hero.split', true);
      const media = placed('content.media', false);
      const shown = { labelShown: true, lineShown: true, ringed: true };
      expect(await page.evaluate('window.__page()')).toBe(hero.owner.id);
      // The lowest text field of a placement on another page.
      const away = await go(field(media, 'linkLabel'));
      expect(await page.evaluate('window.__page()')).toBe(media.owner.id);
      expect(away).toMatchObject(shown);
      expect(away.scrolled).toBeGreaterThan(0);
      // And another page's, with the Inspector scrolled already.
      const back = await go(field(hero, 'secondaryLabel'));
      expect(await page.evaluate('window.__page()')).toBe(hero.owner.id);
      expect(back).toMatchObject(shown);
      expect(back.scrolled).toBeGreaterThan(0);
      // On the element already: up to a field above, and to one taller than a short Inspector has room for, whose label
      // and first control show.
      expect(await go(field(hero, 'eyebrow'))).toMatchObject(shown);
      expect(await go(field(hero, 'image'))).toMatchObject(shown);
      expect(await go(field(hero, 'secondaryLabel'))).toMatchObject(shown);
      // A list row's field, clear of the row's own head as well; and an image's description, at the foot of its block.
      const points = state.components[media.node.definitionId].properties.points;
      const items = (media.node.props.points ?? (points.type === 'list' ? points.default : [])) as Array<{ id: string }>;
      const item = field(media, 'points', { itemId: items.at(-1)!.id, field: 'text' });
      expect(await go(item)).toMatchObject(shown);
      expect(await go(field(hero, 'image', { control: 'alt' }))).toMatchObject({ lineShown: true, ringed: true });
    });

  it('has the field in place before the first key is typed into it', async () => {
    await open(776);
    const hero = placed('hero.split', true);
    await go(field(placed('content.media', false), 'heading'));
    await ask(field(hero, 'secondaryLabel'));
    await page.keyboard.type('ROOMY ', { delay: 30 });
    await expect.poll(() => look()).toMatchObject({ labelShown: true, lineShown: true });
    expect(await page.evaluate('document.activeElement.value')).toContain('ROOMY');
  });
});
