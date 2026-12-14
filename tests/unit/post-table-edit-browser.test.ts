/**
 * Changing the rows and columns of a table in the Posts writer (#5836), in a real browser: a row or column inserted or
 * deleted at the caret's cell, every other cell's words, marks and links kept in the row and column they were in, and
 * the stored text read back as the site will show it.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RichSpan, RichText } from '../../src/shared/types';

const browserInstalled = existsSync(chromium.executablePath());

let browser: Browser;
let page: Page;
let script = '';

const state = {
  pages: { about: { id: 'about', route: '/about/' } },
  collections: { posts: { settings: { id: 'posts', name: 'Posts', route: '/posts/' }, entries: {} } },
  assets: { assets: {} },
  site: { pageOrder: ['about'] }
};

/** The writer showing `body`, with the caret at the start of the first text holding `at`. */
async function writer(body: RichText, at: string) {
  await page.setContent(`<!doctype html><div id="body" contenteditable="true"></div><script>${script}</script>
<script>
{
  window.state = ${JSON.stringify(state)};
  const el = document.getElementById('body');
  postDom.renderArticle(el, ${JSON.stringify(body)}, window.state, null);
  // As PostWriter's key handler: Tab moves between a table's cells.
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && postDom.tableTab(el, e.shiftKey)) e.preventDefault();
  });
  el.focus();
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let t = w.nextNode();
  while (t && !t.data.includes(${JSON.stringify(at)})) t = w.nextNode();
  const r = document.createRange();
  r.setStart(t, t.data.indexOf(${JSON.stringify(at)}));
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}
</script>`);
}
const read = () => page.evaluate<RichText>(`postDom.readArticle(document.getElementById('body'), window.state)`);
const edit = (e: string) => page.evaluate<boolean>(`postDom.editTable(document.getElementById('body'), ${JSON.stringify(e)})`);
const edits = () => page.evaluate<Record<string, boolean> | null>(`postDom.tableEdits(document.getElementById('body'))`);
/** The text of the cell the caret is in. */
const caretCell = () =>
  page.evaluate<string | null>(`(() => {
    const n = getSelection().anchorNode;
    return (n.nodeType === 1 ? n : n.parentElement).closest('td, th')?.textContent ?? null;
  })()`);

/** The tag of the cell the caret is in. */
const caretTag = () =>
  page.evaluate<string | null>(`(() => {
    const n = getSelection().anchorNode;
    return (n.nodeType === 1 ? n : n.parentElement).closest('td, th')?.tagName ?? null;
  })()`);

const w = (text: string): RichSpan[] => [{ text }];
const p = (text: string) => ({ type: 'p' as const, spans: [{ text }] });

/** A ferry timetable: its headings, and sailings whose words carry emphasis and a link. */
const timetable: RichText = [
  p('Sailings'),
  {
    type: 'table',
    head: true,
    rows: [
      [w('From'), w('To'), w('Departs')],
      [w('Pier 7'), [{ text: 'West Quay', link: { type: 'page', target: 'about' } }], w('09:00')],
      [w('Pier 7'), w('Isle Road'), [{ text: '12:30', strong: true }]],
      [[{ text: 'Harbour', em: true }], w('West Quay'), w('17:45')]
    ]
  },
  p('Times are local.')
];

describe.skipIf(!browserInstalled)('changing the rows and columns of a post table (#5836)', () => {
  beforeAll(async () => {
    const out = (await build({
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: Object.fromEntries(
          ['shared', 'engine', 'generator', 'pipeline', 'catalogue', 'runtime'].map((d) => [`@${d}`, resolve(`src/${d}`)])
        )
      },
      build: {
        write: false,
        minify: false,
        lib: { entry: resolve('src/renderer/src/lib/post-dom.ts'), formats: ['iife'], name: 'postDom' }
      }
    })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
    script = (Array.isArray(out) ? out[0] : out).output[0].code;
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
    page = await browser.newPage();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it('adds a Fare column between the destination and the time, and removes the middle sailing', async () => {
    await writer(timetable, 'To');
    expect(await edit('columnRight')).toBe(true);
    // The caret is in the new heading cell, a heading like the ones beside it.
    expect(await caretTag()).toBe('TH');
    await page.keyboard.type('Fare');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.type('$12');
    // The middle sailing goes; the caret moves to the cell below it.
    await page.evaluate(`{
      const t = [...document.querySelectorAll('td')].find((c) => c.textContent === 'Isle Road').firstChild;
      const r = document.createRange();
      r.setStart(t, 0);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }`);
    expect(await edit('deleteRow')).toBe(true);
    expect(await caretCell()).toBe('West Quay');
    expect(await read()).toEqual([
      p('Sailings'),
      {
        type: 'table',
        head: true,
        rows: [
          [w('From'), w('To'), w('Fare'), w('Departs')],
          [w('Pier 7'), [{ text: 'West Quay', link: { type: 'page', target: 'about' } }], w('$12'), w('09:00')],
          [[{ text: 'Harbour', em: true }], w('West Quay'), [], w('17:45')]
        ]
      },
      p('Times are local.')
    ]);
  });

  it('inserts rows above and below and columns to the left, each cell kept in its place', async () => {
    const texts = async () => ((await read())[1] as { rows: RichSpan[][][] }).rows.map((r) => r.map((c) => c.map((s) => s.text).join('')));
    await writer(timetable, 'Isle Road');
    expect(await edit('rowAbove')).toBe(true);
    // The caret is in the new row, in the column it was in.
    await page.keyboard.type('Ferry');
    expect(await texts()).toEqual([
      ['From', 'To', 'Departs'],
      ['Pier 7', 'West Quay', '09:00'],
      ['', 'Ferry', ''],
      ['Pier 7', 'Isle Road', '12:30'],
      ['Harbour', 'West Quay', '17:45']
    ]);
    await writer(timetable, 'Isle Road');
    expect(await edit('rowBelow')).toBe(true);
    expect(await edit('columnLeft')).toBe(true);
    expect(await texts()).toEqual([
      ['From', '', 'To', 'Departs'],
      ['Pier 7', '', 'West Quay', '09:00'],
      ['Pier 7', '', 'Isle Road', '12:30'],
      ['', '', '', ''],
      ['Harbour', '', 'West Quay', '17:45']
    ]);
  });

  it('starts the body with a row below the heading row, and puts none above it', async () => {
    await writer(timetable, 'Departs');
    expect((await edits())?.rowAbove).toBe(false);
    expect(await edit('rowAbove')).toBe(false);
    expect(await edit('rowBelow')).toBe(true);
    await page.keyboard.type('Weekdays');
    expect(await page.evaluate(`document.querySelectorAll('thead tr').length`)).toBe(1);
    const table = (await read())[1] as { head?: true; rows: RichSpan[][][] };
    expect(table.head).toBe(true);
    expect(table.rows[0]).toEqual([w('From'), w('To'), w('Departs')]);
    expect(table.rows[1]).toEqual([[], [], w('Weekdays')]);
  });

  it('deletes the heading row, leaving a table of plain rows', async () => {
    await writer(timetable, 'From');
    expect(await edit('deleteRow')).toBe(true);
    expect(await caretCell()).toBe('Pier 7');
    const table = (await read())[1] as { head?: true; rows: RichSpan[][][] };
    expect(table.head).toBeUndefined();
    expect(table.rows.length).toBe(3);
    expect(table.rows[0][0]).toEqual(w('Pier 7'));
  });

  it('deletes a column, and never the last row or column, which Delete table takes instead', async () => {
    await writer(
      [
        p('Before'),
        {
          type: 'table',
          rows: [
            [w('a'), w('b')],
            [w('c'), w('d')]
          ]
        }
      ],
      'b'
    );
    expect(await edit('deleteColumn')).toBe(true);
    expect(await caretCell()).toBe('a');
    expect(await read()).toEqual([p('Before'), { type: 'table', rows: [[w('a')], [w('c')]] }]);
    expect((await edits())?.deleteColumn).toBe(false);
    expect(await edit('deleteColumn')).toBe(false);
    expect(await edit('deleteRow')).toBe(true);
    expect((await edits())?.deleteRow).toBe(false);
    expect(await edit('deleteTable')).toBe(true);
    // The caret is in the paragraph left in the table's place, ready to type in.
    await page.keyboard.type('After');
    expect(await read()).toEqual([p('Before'), p('After')]);
    expect(await edits()).toBeNull();
  });

  it('keeps an imported table of any width, its rows of different lengths where they were', async () => {
    await page.setContent(`<!doctype html><div id="body" contenteditable="true"><table><tbody>
      <tr><td>One</td><td>Two</td><td>Three</td><td>Four</td><td>Five</td></tr>
      <tr><td>Short</td></tr>
    </tbody></table><p><br></p></div><script>${script}</script>
    <script>
    {
      window.state = ${JSON.stringify(state)};
      const t = [...document.querySelectorAll('td')].find((c) => c.textContent === 'Four').firstChild;
      const r = document.createRange();
      r.setStart(t, 0);
      document.getElementById('body').focus();
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
    </script>`);
    expect(await edit('columnLeft')).toBe(true);
    // The short row has no cell there to move: it is left as it was.
    expect(await page.evaluate(`[...document.querySelectorAll('tr')].map((r) => r.cells.length)`)).toEqual([6, 1]);
    const table = (await read())[0] as { rows: RichSpan[][][] };
    expect(table.rows.map((r) => r.map((c) => c.map((s) => s.text).join('')))).toEqual([
      ['One', 'Two', 'Three', '', 'Four', 'Five'],
      ['Short', '', '', '', '', '']
    ]);
    expect(await edit('deleteColumn')).toBe(true);
    expect(await caretCell()).toBe('Four');
    expect(await page.evaluate(`[...document.querySelectorAll('tr')].map((r) => r.cells.length)`)).toEqual([5, 1]);
  });

  it('keeps a short heading row as a heading row when its only cell is in the column deleted', async () => {
    await page.setContent(`<!doctype html><div id="body" contenteditable="true"><table><thead><tr><th>Ferries</th></tr></thead><tbody>
      <tr><td>Pier 7</td><td>09:00</td></tr>
    </tbody></table><p><br></p></div><script>${script}</script>
    <script>
    {
      window.state = ${JSON.stringify(state)};
      const t = [...document.querySelectorAll('td')].find((c) => c.textContent === 'Pier 7').firstChild;
      const r = document.createRange();
      r.setStart(t, 0);
      document.getElementById('body').focus();
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
    </script>`);
    expect(await edit('deleteColumn')).toBe(true);
    expect(await caretCell()).toBe('09:00');
    expect(await page.evaluate(`[...document.querySelectorAll('tr')].map((r) => [...r.cells].map((c) => c.tagName))`)).toEqual([
      ['TH'],
      ['TD']
    ]);
    expect(await read()).toEqual([{ type: 'table', head: true, rows: [[[]], [w('09:00')]] }]);
  });

  it('adds no column past the widest a table holds', async () => {
    const wide = Array.from({ length: 30 }, (_, i) => w(`c${i}`));
    await writer([{ type: 'table', rows: [wide] }], 'c3');
    const can = await edits();
    expect(can?.columnLeft).toBe(false);
    expect(can?.columnRight).toBe(false);
    expect(can?.rowBelow).toBe(true);
    expect(await edit('columnRight')).toBe(false);
  });

  it('does nothing outside a table', async () => {
    await writer(timetable, 'Sailings');
    expect(await edits()).toBeNull();
    expect(await edit('rowBelow')).toBe(false);
  });
});
