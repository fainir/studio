/**
 * A table in the Posts writer (#5833), drawn with the editor's own stylesheets in a real browser: the moment Table is
 * pressed, its empty rows and columns can be seen and each cell clicked on its own; a partly filled table keeps room in
 * its empty columns; and neighbouring values are kept apart, with rules between the cells in both appearances and in
 * the narrow writer beside Inspector.
 */
import { existsSync, readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Imported only so a change to these stylesheets reaches this test through the import graph (test:changed runs the
// tests a branch's changes reach); the page below reads them from disk.
import '../../src/renderer/src/styles/tokens.css?raw';
import '../../src/renderer/src/styles/reset.css?raw';
import '../../src/renderer/src/panels/PostsPanel.css?raw';

const css = (path: string) => readFileSync(`src/renderer/src/${path}`, 'utf8');
const tokens = css('styles/tokens.css');
const reset = css('styles/reset.css');
const posts = css('panels/PostsPanel.css');

const browserInstalled = existsSync(chromium.executablePath());

let browser: Browser;
let page: Page;

/** A table as the writer's insertTable and tableElement draw it: a heading row, then body rows, an empty cell a <br>. */
function table(rows: string[][]): string {
  const cell = (tag: string, words: string) => `<${tag}>${words || '<br>'}</${tag}>`;
  const [head, ...body] = rows;
  return `<table><thead><tr>${head.map((w) => cell('th', w)).join('')}</tr></thead><tbody>${body
    .map((r) => `<tr>${r.map((w) => cell('td', w)).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

const empty = (columns: number, rows: number) => Array.from({ length: rows }, () => Array.from({ length: columns }, () => ''));

/** The writer `width` px wide (its text column), in `appearance`, holding a paragraph and then `html`. */
async function writer(html: string, width = 640, appearance: 'light' | 'dark' = 'light') {
  await page.setContent(`<!doctype html><html data-appearance="${appearance}"><head><style>
@layer tokens, reset, base, primitives, layout, components;
${tokens}
${reset}
${posts}
</style></head><body><div style="width:${width}px;padding:0 12px"><div class="post-body" contenteditable="true"><p>Tuesday ferries</p>${html}<p><br></p></div></div></body></html>`);
}

type Rect = { x: number; y: number; width: number; height: number };
type Cell = Rect & { border: number; borderColor: string; hit: boolean; text: Rect | null };

/** Every cell of the writer's table, row by row: its box, its rule, whether a click at its middle lands in it, and its words' box. */
const cells = () =>
  page.evaluate<Cell[][]>(`[...document.querySelectorAll('.post-body > table tr')].map((tr) =>
    [...tr.children].map((c) => {
      const r = c.getBoundingClientRect();
      const s = getComputedStyle(c);
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const range = document.createRange();
      range.selectNodeContents(c);
      const t = range.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        border: Math.min(...['top', 'right', 'bottom', 'left'].map((side) => parseFloat(s.getPropertyValue('border-' + side + '-width')))),
        borderColor: s.borderTopColor,
        hit: !!hit && c.contains(hit),
        text: c.textContent ? { x: t.x, y: t.y, width: t.width, height: t.height } : null
      };
    })
  )`);

const box = (selector: string) =>
  page.evaluate<Rect>(
    `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`
  );

/** The alpha of a computed colour: 0 when nothing is drawn. */
const alpha = (color: string) => {
  const m = /rgba?\(([^)]+)\)/.exec(color);
  if (!m) return 1;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  return parts.length > 3 ? parseFloat(parts[3]) : 1;
};

describe.skipIf(!browserInstalled)('a table in the post writer (#5833)', () => {
  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
    page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it('shows a new empty table across the text, every cell a ruled target of its own, in both appearances', async () => {
    for (const appearance of ['light', 'dark'] as const) {
      await writer(table(empty(3, 3)), 640, appearance);
      const body = await box('.post-body');
      const grid = await cells();
      expect(grid).toHaveLength(3);
      for (const row of grid) {
        expect(row).toHaveLength(3);
        for (const c of row) {
          // A third of the text column each, and a line tall: never the 2 px sliver the issue measured.
          expect(c.width, appearance).toBeGreaterThan(body.width / 4);
          expect(c.height, appearance).toBeGreaterThanOrEqual(28);
          expect(c.hit, appearance).toBe(true);
          expect(c.border, appearance).toBeGreaterThanOrEqual(1);
          expect(alpha(c.borderColor), appearance).toBeGreaterThan(0);
        }
      }
      // The table is no wider than the text it sits in.
      const t = await box('.post-body > table');
      expect(t.width).toBeLessThanOrEqual(body.width + 0.5);
    }
  });

  it('keeps room in the empty columns of a partly filled table and keeps neighbouring values apart', async () => {
    await writer(
      table([
        ['Name', '', ''],
        ['Pier 7', 'West Quay', ''],
        ['', '', '']
      ])
    );
    const body = await box('.post-body');
    const grid = await cells();
    for (const row of grid) for (const c of row) expect(c.width).toBeGreaterThan(body.width / 6);
    const [pier, quay] = grid[1];
    // The words of two cells side by side sit well apart, a rule between them.
    expect(quay.text!.x - (pier.text!.x + pier.text!.width)).toBeGreaterThanOrEqual(12);
    expect(pier.hit && quay.hit && grid[2][2].hit).toBe(true);
  });

  it('fits a table in the narrow writer beside Inspector and keeps each cell clickable', async () => {
    await writer(table(empty(4, 2)), 360);
    const body = await box('.post-body');
    const t = await box('.post-body > table');
    expect(t.width).toBeLessThanOrEqual(body.width + 0.5);
    for (const row of await cells())
      for (const c of row) {
        expect(c.width).toBeGreaterThanOrEqual(40);
        expect(c.hit).toBe(true);
      }
  });

  it('keeps a table of the most columns a post holds inside the text, every cell still drawn and clickable', async () => {
    await writer(table(empty(30, 2)), 460);
    const body = await box('.post-body');
    const t = await box('.post-body > table');
    expect(t.width).toBeLessThanOrEqual(body.width + 0.5);
    for (const row of await cells())
      for (const c of row) {
        expect(c.width).toBeGreaterThan(0);
        expect(c.border).toBeGreaterThanOrEqual(1);
        expect(c.hit).toBe(true);
      }
  });

  it('keeps each filled cell’s words inside its own cell in a wide table, however many columns', async () => {
    for (const [columns, width] of [
      [8, 460],
      [16, 460],
      [30, 460],
      [30, 640]
    ]) {
      await writer(table(Array.from({ length: 2 }, () => Array.from({ length: columns }, () => 'Harbour'))), width);
      const body = await box('.post-body');
      expect((await box('.post-body > table')).width, `${columns} at ${width}`).toBeLessThanOrEqual(body.width + 0.5);
      for (const row of await cells())
        for (const c of row) {
          expect(c.text!.x, `${columns} at ${width}`).toBeGreaterThanOrEqual(c.x);
          expect(c.text!.x + c.text!.width, `${columns} at ${width}`).toBeLessThanOrEqual(c.x + c.width + 0.5);
        }
    }
  });
});
