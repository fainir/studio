/**
 * Settings → Keyboard shortcuts lists every editor shortcut (#2267), in a section of its own (#5911). Opened for it
 * (Cmd/Ctrl+/, the command menu's Keyboard shortcuts), focus lands in its search; opened any other way it starts on the
 * tab as before. A search narrows the reference and says how many it found, and Escape clears it before it closes
 * Settings. The real Settings dialog and store run in a real browser over a fake preload bridge.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://settings-shortcut-reference.test';
const src = (path: string) => JSON.stringify(resolve('src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { SettingsModal } from ${src('renderer/src/panels/SettingsModal')};`,
  `import { KEYBOARD_SHORTCUTS, useStore } from ${src('renderer/src/store')};`,
  'window.mount = (reference, askAi) => {',
  "  const settings = { appearance: 'system', developerMode: false, externalEditor: { kind: 'system' }, gitSnapshots: false, liveRelayUrl: null, shortcuts: { askAi }, ai: { provider: 'openai', models: { openai: 'gpt-a', anthropic: 'claude-a', local: '' }, local: { baseURL: 'http://127.0.0.1:9/v1', allowRemote: false, toolMode: 'native', contextWindow: null, modelsByServer: {} }, sendOnEnter: true, setupAcknowledged: true } };",
  '  window.bridge.settings = settings;',
  "  flushSync(() => useStore.setState({ settings, providers: [], modal: reference ? KEYBOARD_SHORTCUTS : { kind: 'settings' } }));",
  "  flushSync(() => createRoot(document.getElementById('root')).render(h(SettingsModal)));",
  '};'
].join('\n');

/** The preload bridge, on a Windows machine, so the keys read by name. */
const BRIDGE = `
  window.bridge = {};
  const b = window.bridge;
  b.saved = [];
  const answers = { 'app.getSettings': () => b.settings, 'ai.providers': () => [], 'app.setSettings': (patch) => { b.saved.push(patch); return (b.settings = { ...b.settings, ai: { ...b.settings.ai, ...patch.ai } }); } };
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'win32' : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => (path === 'on' ? () => {} : Promise.resolve(answers[path] ? answers[path](...args) : undefined))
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
        name: 'settings-shortcut-reference',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The settings dialog did not bundle');
  return chunk.code;
}

describe.skipIf(!browserInstalled)('the keyboard shortcuts reference in Settings', { timeout: 30_000 }, () => {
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
  beforeEach(() => {
    errors = [];
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  const mount = async (reference: boolean, askAi = 'Mod+J') => {
    context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    context.setDefaultTimeout(5_000);
    page = await context.newPage();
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
    await page.evaluate(([r, k]) => (globalThis as unknown as { mount(...a: unknown[]): void }).mount(r, k), [
      reference,
      askAi
    ] as unknown[]);
  };
  const keysFor = (table: string, action: string) =>
    page
      .getByRole('table', { name: table })
      .getByRole('row', { name: new RegExp(`^${action}`) })
      .getByRole('cell')
      .innerText();

  it('lands in the Keyboard shortcuts section’s search when opened for it', async () => {
    await mount(true);
    await expect.poll(() => page.evaluate(`document.activeElement?.id`)).toBe('settings-shortcut-search');
    expect(await page.getByRole('tab', { name: 'Keyboard shortcuts' }).getAttribute('aria-selected')).toBe('true');
  });

  it('narrows the reference to a search, says how many it found, and clears it on Escape before closing', async () => {
    await mount(true);
    const search = page.getByRole('searchbox', { name: 'Search keyboard shortcuts' });
    await search.fill('arrow');
    await page.getByRole('table', { name: 'Image focus point' }).waitFor();
    expect(await page.getByRole('table', { name: 'Code editor' }).count()).toBe(0);
    expect(await page.locator('#settings-shortcut-count').innerText()).toMatch(/^\d+ shortcuts in \d+ groups$/);
    await search.press('Escape');
    await expect.poll(() => search.inputValue()).toBe('');
    expect(await page.getByRole('dialog').count()).toBe(1);
    await search.fill('zzqx');
    await page.getByText('No shortcut matches “zzqx”.').waitFor();
  });

  it('starts on the tab when opened any other way', async () => {
    await mount(false);
    await expect.poll(() => page.evaluate(`document.activeElement?.id`)).toBe('settings-tab-general');
  });

  it('lists the editor’s shortcuts by where they work, as this platform writes them', async () => {
    await mount(true, 'Mod+Shift+L');
    await page.getByRole('table', { name: 'Anywhere in the editor' }).waitFor();
    for (const name of [
      'Anywhere in the editor',
      'Project',
      'Selected sections and elements',
      'Pages and Layers',
      'Preview',
      'Code editor',
      'Image focus point'
    ])
      expect(await page.getByRole('table', { name }).count(), name).toBe(1);
    expect(await keysFor('Anywhere in the editor', 'Command menu')).toBe('Ctrl+K');
    expect(await keysFor('Anywhere in the editor', 'Move to the next pane or waiting notice')).toBe('F6');
    // Edit with AI on the key it has now, which the recorder above it changes.
    expect(await keysFor('Anywhere in the editor', 'Edit with AI')).toBe('Ctrl+Shift+L');
    expect(await keysFor('Project', 'Redo')).toBe('Ctrl+Y');
    expect((await keysFor('Code editor', 'Leave the code editor')).replace(/\s+/g, ' ')).toBe('Esc then Tab');
  });
  it('offers what Enter does while writing as a choice beside the keys, and saves it', async () => {
    await mount(false);
    await page.getByRole('tab', { name: 'Keyboard shortcuts' }).click();
    const group = page.getByRole('radiogroup', { name: 'Enter in an AI message' });
    const send = group.getByRole('radio', { name: 'Send' });
    const newline = group.getByRole('radio', { name: 'New line' });
    expect(await send.getAttribute('aria-checked')).toBe('true');
    await newline.click();
    await expect.poll(() => page.evaluate('window.bridge.saved')).toEqual([{ ai: { sendOnEnter: false } }]);
    await expect.poll(() => newline.getAttribute('aria-checked')).toBe('true');
    // With Enter starting a line, the row says which key sends instead.
    await expect.poll(() => page.locator('#settings-send-key-note').innerText()).toContain('Ctrl+Enter sends');
    // The arrow keys choose too, and back again.
    await newline.press('ArrowLeft');
    await expect.poll(() => page.evaluate('window.bridge.saved')).toEqual([{ ai: { sendOnEnter: false } }, { ai: { sendOnEnter: true } }]);
    await expect.poll(() => send.getAttribute('aria-checked')).toBe('true');
    // Gone from the provider settings.
    await page.getByRole('tab', { name: 'AI assistant' }).click();
    expect(await page.getByText('press Enter', { exact: false }).filter({ visible: true }).count()).toBe(0);
  });
});
