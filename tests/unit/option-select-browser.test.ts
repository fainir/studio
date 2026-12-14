/**
 * The shared select (OptionSelect), in a real browser with the editor's stylesheets, as the Themes view's Sort uses it:
 * options with a line each and no marks. The chosen one's check leads its row in a column every row keeps, so no row
 * grows to fit it; the list lines up with the button's end when asked, and with its other edge when its own side has no
 * room; and the keys choose only what they moved to: not a row the pointer is on, not after a name that matches nothing
 * or an Alt+Down, and not a row that arrived under a pointer that never moved.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://option-select.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h, useState } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  `import { OptionSelect } from ${renderer('components/OptionSelect')};`,
  'const OPTIONS = [',
  "  { value: 'hot', label: 'Hot', detail: 'Featured and rising themes first' },",
  "  { value: 'newest', label: 'Newest', detail: 'The latest designs first' },",
  "  { value: 'top', label: 'Top picks', detail: 'Our editors’ picks first' },",
  "  { value: 'name', label: 'Name', detail: 'A to Z by design name' }",
  '];',
  'window.changes = [];',
  'function Fixture() {',
  "  const [value, setValue] = useState('hot');",
  "  const [align, setAlign] = useState('start');",
  "  const [place, setPlace] = useState('end');",
  '  window.reset = () => { setValue("hot"); window.changes = []; };',
  '  window.setAlign = setAlign;',
  '  window.setPlace = setPlace;',
  // A 150px select, at the end of a 700px line (Sort's place) or at its start, under a list asked to be 312px wide.
  '  return h("div", { style: { width: "700px", padding: "40px 0 0 40px", display: "flex", justifyContent: place === "end" ? "flex-end" : "flex-start" } },',
  '    h("span", { id: "sort-label" }, "Sort"),',
  '    h("div", { style: { width: "150px" } },',
  '      h(OptionSelect, { value, options: OPTIONS, labelledBy: "sort-label", align, listClassName: "fixture-list", testId: "sort", onChange: (v) => { window.changes.push(v); setValue(v); } })),',
  '    h("button", { id: "after" }, "After"));',
  '}',
  'createRoot(document.getElementById("root")).render(h(Fixture));'
].join('\n');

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
        name: 'option-select',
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
  if (!chunk || chunk.type !== 'chunk') throw new Error('the select did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  return { script: chunk.code, styles };
}

let browser: Browser;
let page: Page;
const errors: string[] = [];

const button = () => page.getByRole('combobox', { name: /^Sort/ });
const list = () => page.getByTestId('sort-list');
const option = (name: string) => list().getByRole('option', { name });
const changes = () => page.evaluate<string[]>('window.changes');
const active = () =>
  page.evaluate<string | null>(`document.querySelector('[data-testid="sort-list"] .is-active .option-select-name')?.textContent ?? null`);
const box = (sel: string) =>
  page.evaluate<{ left: number; right: number; top: number; height: number }>(
    `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, height: r.height }; })()`
  );

/** What a row is asked for in the page; the unit tsconfig has no DOM types. */
type Box = { getBoundingClientRect(): { height: number; left: number } };
type Row = Box & { querySelector(sel: string): Box | null };

describe.skipIf(!browserInstalled)('the shared select, as Sort uses it', () => {
  beforeAll(async () => {
    const [{ script, styles }] = await Promise.all([bundle(), chromium.launch().then((b) => (browser = b))]);
    page = await browser.newPage({ viewport: { width: 800, height: 700 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head><style>${styles} .fixture-list { min-width: 312px; }</style></head><body><div id="root"></div></body></html>`
      })
    );
    await page.goto(SITE);
    await page.addScriptTag({ content: script });
    await button().waitFor();
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(async () => {
    await page.keyboard.press('Escape');
    await page.mouse.move(790, 690);
    await page.evaluate('window.setAlign("start"); window.setPlace("end"); window.reset()');
  });
  afterEach(() => {
    expect(errors).toEqual([]);
  });

  it('leads every row with the check’s column, so the chosen row is no taller and every name starts at one edge', async () => {
    for (const pick of ['Hot', 'Name']) {
      await button().click();
      await option(pick).click();
      await button().click();
      await expect.poll(() => list().isVisible()).toBe(true);
      const rows = await list()
        .locator('[role="option"]')
        .evaluateAll((els: unknown[]) =>
          (els as Row[]).map((el) => ({
            height: Math.round(el.getBoundingClientRect().height),
            nameLeft: Math.round(el.querySelector('.option-select-name')!.getBoundingClientRect().left),
            leadCheck: !!el.querySelector(':scope > .option-select-lead > .option-select-check'),
            otherCheck: !!el.querySelector('.option-select-about .option-select-check')
          }))
        );
      expect(new Set(rows.map((r) => r.height)).size, pick).toBe(1);
      expect(new Set(rows.map((r) => r.nameLeft)).size, pick).toBe(1);
      expect(rows.map((r) => r.leadCheck)).toEqual(['Hot', 'Newest', 'Top picks', 'Name'].map((n) => n === pick));
      expect(rows.some((r) => r.otherCheck)).toBe(false);
      await page.keyboard.press('Escape');
    }
  });

  it('lines its list up with the button’s end when asked, and with its other edge when its own side has no room', async () => {
    await page.evaluate('window.setAlign("end")');
    await button().click();
    await expect.poll(() => list().isVisible()).toBe(true);
    const b = await box('.option-select-button');
    const l = await box('[data-testid="sort-list"]');
    expect(Math.round(l.right)).toBe(Math.round(b.right));
    expect(l.right - l.left).toBeGreaterThan(b.right - b.left);
    await page.keyboard.press('Escape');

    // Start-aligned, at the end of a line with no room past it: it takes the button's end rather than an edge of neither.
    await page.setViewportSize({ width: 760, height: 700 });
    await page.evaluate('window.setAlign("start")');
    await button().click();
    await expect.poll(() => list().isVisible()).toBe(true);
    const b2 = await box('.option-select-button');
    const l2 = await box('[data-testid="sort-list"]');
    expect(Math.round(l2.right)).toBe(Math.round(b2.right));
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 800, height: 700 });
  });

  it('chooses nothing on Tab after a name that matches nothing, or an Alt+Down, over the row the pointer is on', async () => {
    await button().click();
    await option('Newest').hover();
    expect(await active()).toBe('Newest');
    await page.keyboard.press('z');
    await page.keyboard.press('Tab');
    expect(await changes()).toEqual([]);

    await button().focus();
    await button().click();
    await option('Top picks').hover();
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Tab');
    expect(await changes()).toEqual([]);
  });

  it('keeps the keys’ highlight when the list opens under a pointer that never moved', async () => {
    // The pointer rests where the list's second row will appear.
    await button().click();
    const second = await option('Newest').boundingBox();
    await page.keyboard.press('Escape');
    await page.mouse.move(second!.x + 20, second!.y + second!.height / 2);
    await page.mouse.move(second!.x + 20, second!.y + second!.height / 2 + 1);
    await button().focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => list().isVisible()).toBe(true);
    await page.waitForTimeout(100);
    expect(await active()).toBe('Hot');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    expect(await active()).toBe('Top picks');
    // The keys' row wears the focus ring; a row the pointer moves to wears the tint alone.
    expect(await list().locator('.is-active.is-keyed').count()).toBe(1);
    await option('Name').hover();
    expect(await active()).toBe('Name');
    expect(await list().locator('.is-keyed').count()).toBe(0);
  });

  it('starts a name typed afresh each time the list opens', async () => {
    await button().focus();
    await page.keyboard.press('n');
    expect(await active()).toBe('Newest');
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    expect(await active()).toBe('Top picks');
  });
});
