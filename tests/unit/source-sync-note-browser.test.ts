/**
 * The synced collection's note in the Content sidebar (#6174), the real component and stylesheets in a real browser: its
 * button sits on its own line, so the status keeps the note's width however long the countdown on the button is, at
 * every sidebar width, and the records under the note don't move as the countdown runs out.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PANEL_DEFAULTS, PANEL_LIMITS } from '../../src/renderer/src/lib/layout';
// Bundled into the browser fixture below; imported statically too so `vitest --changed` selects this test.
import '../../src/renderer/src/panels/PostsPanel.css?raw';
import '../../src/renderer/src/panels/SourceSyncNote.tsx?raw';
import '../../src/renderer/src/styles/index.css?raw';

const browserInstalled = existsSync(chromium.executablePath());
const src = (path: string) => JSON.stringify(resolve('src', path));

const ENTRY = [
  `import ${src('renderer/src/styles/index.css')};`,
  `import ${src('renderer/src/panels/PostsPanel.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { SourceSyncNote } from ${src('renderer/src/panels/SourceSyncNote')};`,
  "const root = createRoot(document.getElementById('root'));",
  'window.mount = (width, cooldown, status) => flushSync(() => root.render(',
  "  h('aside', { className: width < 250 ? 'side-panel narrow' : 'side-panel', style: { width: `${width}px`, height: '900px' } },",
  "    h('div', { className: 'side-panel-view' }, h('div', { className: 'posts-panel' },",
  "      h(SourceSyncNote, { name: 'Harbour blog', attached: true, syncing: false, status, canSync: true, cooldown, onSync: () => {} })",
  '    ))',
  '  )',
  '));'
].join('\n');

async function bundle(): Promise<{ script: string; styles: string }> {
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@shared': resolve('src/shared') } },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'source-sync-note',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('The note did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  return { script: chunk.code, styles };
}

const AT = '2026-12-14T09:30:00.000Z';
const COUNTS = { created: 1, updated: 2, unchanged: 0, unpublished: 0, removed: 0, kept: 0, images: 0 };
const STATUSES = {
  synced: { lastSuccessAt: AT, lastCounts: COUNTS },
  failed: { lastSuccessAt: AT, lastCounts: COUNTS, lastFailure: { at: AT, code: 'network' } }
};

describe.skipIf(!browserInstalled)('a synced collection’s note in the sidebar (#6174)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let page: Page;
  const errors: string[] = [];

  beforeAll(async () => {
    const [{ script, styles }, launched] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
    browser = launched;
    page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent('<div id="root"></div>');
    await page.addStyleTag({ content: styles });
    await page.addScriptTag({ content: script });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  });

  async function measure(width: number, cooldown: number, status: object) {
    await page.evaluate(([w, c, s]) => (globalThis as unknown as { mount(w: number, c: number, s: unknown): void }).mount(w, c, s), [
      width,
      cooldown,
      status
    ] as const);
    return page.locator('.posts-source-note').evaluate((node) => {
      type El = {
        scrollWidth: number;
        clientWidth: number;
        scrollHeight: number;
        clientHeight: number;
        getBoundingClientRect(): { left: number; right: number; top: number; bottom: number; width: number; height: number };
        querySelector(sel: string): El;
      };
      const note = node as unknown as El;
      const button = note.querySelector('button');
      const n = note.getBoundingClientRect();
      const t = note.querySelector('.posts-source-text').getBoundingClientRect();
      const b = button.getBoundingClientRect();
      const icon = note.querySelector('svg').getBoundingClientRect();
      return {
        iconOnFirstLine: Math.abs(icon.top + icon.height / 2 - (t.top + 8)) <= 1.5,
        noteWidth: n.width,
        noteHeight: n.height,
        textWidth: t.width,
        buttonBelow: b.top >= t.bottom - 0.5,
        buttonInside: b.left >= n.left && b.right <= n.right - 1,
        buttonCut: button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight
      };
    });
  }

  for (const [state, status] of Object.entries(STATUSES)) {
    for (const width of [PANEL_LIMITS.left.min, PANEL_DEFAULTS.left, PANEL_LIMITS.left.max]) {
      it(`keeps the ${state} status readable and still through the countdown at ${width}px`, async () => {
        const ready = await measure(width, 0, status);
        for (const cooldown of [30, 23, 10, 9, 1, 0]) {
          const m = await measure(width, cooldown, status);
          // The text has the note's width beside its icon.
          expect(m.textWidth).toBeGreaterThan(m.noteWidth - 45);
          expect(m).toMatchObject({
            iconOnFirstLine: true,
            buttonBelow: true,
            buttonInside: true,
            buttonCut: false,
            noteHeight: ready.noteHeight
          });
        }
        expect(errors).toEqual([]);
      });
    }
  }

  it('holds the records still at the minimum width even in a font too wide for the button', async () => {
    const wide = await page.addStyleTag({ content: '.posts-source-sync { font-family: Menlo, monospace; letter-spacing: 1px; }' });
    const ready = await measure(PANEL_LIMITS.left.min, 0, STATUSES.synced);
    for (const cooldown of [30, 10, 9]) {
      const m = await measure(PANEL_LIMITS.left.min, cooldown, STATUSES.synced);
      expect(m).toMatchObject({ buttonInside: true, noteHeight: ready.noteHeight });
    }
    await wide.evaluate((tag) => (tag as unknown as { remove(): void }).remove());
  });
});
