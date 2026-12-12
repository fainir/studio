/**
 * The page's side of a code component part's handles (#4900), with the real preview bridge in a real browser frame: a
 * part is measured for them only when the editor says it declares a size or spacing, its report names the part and item
 * it was measured for (and the gaps it lays its content out with), a drag's preview shows on that part's elements alone
 * (never the same marker in content placed in its slot, nor another placement's), on one item's or every item's, and a
 * shape of its own is tried like its height.
 */
import { existsSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spacingOf } from '../../src/renderer/src/lib/payload';
import { bridge } from './bridge-script';

const browserInstalled = existsSync(chromium.executablePath());

const PIC = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='30'/%3E`;

const FRAME = `<!doctype html><html><head><style>
body{margin:0;font:16px/20px sans-serif}
.so-part--media{display:block;width:300px}
.so-part--copy{max-width:400px}
.sq{display:block;width:300px;aspect-ratio:1/1;box-sizing:border-box}
.so-part--before::before{content:'';display:block;height:200px}
li{display:block;width:200px;height:40px}
ul{margin:0;padding:0}
</style></head><body><div style="width:600px">
<div style="display: contents" data-so-ctx="page:p" data-so-node="hero" data-so-code="true">
  <section><div id="copy" class="so-part--copy">Copy</div><img id="media" class="so-part--media" alt="" src="${PIC}">
  <img id="inline" data-so-part="inline" alt="" src="${PIC}" style="width:120px">
  <div id="panel" class="so-part--panel" style="width:400px;aspect-ratio:2/1;padding-bottom:10px;box-sizing:border-box"><div style="height:150px"></div></div>
  <div id="before" class="so-part--before sq"></div>
  <div id="held" class="so-part--held sq" style="min-height:290px"><div style="height:300px"></div></div>
  <div id="padded" class="so-part--padded sq" style="padding:30px 0;overflow:hidden"><div style="height:500px"></div></div>
  <div id="layer" class="so-part--layer sq" style="position:relative"><div style="position:absolute;inset:0"></div></div>
  <div style="display:flex;flex-direction:column;height:300px"><div id="pulled" class="so-part--pulled sq" style="flex:1 0 auto;min-height:0"></div></div>
  <div style="display:flex;flex-direction:column;height:300px"><div id="shared" class="so-part--shared sq" style="flex:1 0 auto;min-height:0"></div><div style="flex:1 0 0px"></div></div>
  <div style="display:flex;flex-direction:column;height:240px"><div id="deeper" class="so-part--deeper sq" style="flex:1 0 auto;min-height:0"></div><div style="flex:1 0 0px"></div></div>
  <div style="display:flex;flex-direction:column;height:150px"><div id="deepest" class="so-part--deepest sq" style="flex:1 0 auto;min-height:0"></div><div style="flex:1 0 0px"></div></div>
  <div style="display:flex;flex-direction:column;height:320px"><div id="late" class="so-part--late sq" style="flex:1 0 auto;min-height:0"></div><div style="flex:1 1 220px;min-height:0"></div></div>
  <div style="display:grid;height:540px;align-items:stretch"><div id="row" class="so-part--row sq" style="height:auto"></div><div></div></div>
  <div id="scroller" style="height:200px;overflow:auto"><div style="height:100px"></div><div id="kept" class="so-part--kept sq"></div><div style="height:400px"></div></div>
  <div id="twins" style="height:200px;overflow:auto;overflow-anchor:none"><div style="height:100px"></div><div id="twin" class="so-part--twin sq" style="width:100px"></div><div class="so-part--twin sq" style="width:200px"></div><div style="height:40px"></div></div>
  <div id="actions" class="so-part--actions" style="display:flex;gap:8px;width:300px"><span id="first" style="display:block;width:50px">A</span><span id="second" style="display:block;width:50px">B</span></div>
  <div id="split" class="so-part--split" style="display:grid;grid-template-columns:repeat(12,minmax(0,1fr));column-gap:10px;width:590px"><div id="lhs" class="so-part--lhs" style="grid-column:auto / span var(--split, 5);height:40px"></div><div id="rhs" class="so-part--rhs" style="grid-column:auto / span calc(12 - var(--split, 5));height:60px"></div></div>
  <div id="stage" class="so-part--stage" style="--rise:0;--tok:12px;padding-top:100px"><div id="lift" style="transition:padding-top 300ms linear;padding-top:calc(var(--rise) * 1px)"><div id="sheet" class="so-part--sheet" style="margin-top:calc(var(--rise) * -1 * var(--tok));height:50px"></div></div></div>
  <div id="rails"><div class="so-part--rail" style="--rail:10;width:calc(var(--rail) * 4px);height:10px"></div><div id="pinned" class="so-part--pin" style="--pin:10;width:calc(var(--pin) * 4px);height:10px"></div></div>
  <div class="so-part--fixed" style="--fixed:10;width:calc(var(--fixed) * 2px);height:10px"></div>
  <div id="window" style="height:100px;overflow:auto"><div class="so-part--tall" style="--tall:300;height:calc(var(--tall) * 1px)"></div></div>
  <style>#pinned{width:320px !important}.so-part--fixed.so-part--fixed.so-part--fixed.so-part--fixed{--fixed:50 !important}</style>
  <div data-so-ctx="page:p" data-so-node="btn"><img id="stray" class="so-part--media" alt="" src="${PIC}" style="width:40px"></div></section>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="hero2" data-so-code="true"><img id="other" class="so-part--media" alt="" src="${PIC}" style="width:40px"></div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="plans" data-so-part-items='{"so-oi-aaa":["card","p,1"],"so-oi-bbb":["card","p_two"]}' data-so-code="true">
  <ul><li id="c1" class="so-part--card so-oi-aaa">One</li><li id="c2" class="so-part--card so-oi-bbb">Two</li></ul>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="alt" data-so-part-items='{"so-oi-r1c":["rowCopy","r1"],"so-oi-r1p":["rowPicture","r1"],"so-oi-r2c":["rowCopy","r,2"],"so-oi-r2p":["rowPicture","r,2"],"so-oi-r2r":["row","r,2"],"so-oi-r3c":["rowCopy","r3"],"so-oi-r3p":["rowPicture","r3"]}' data-so-code="true">
  <ul class="so-part--rows">
    <li class="so-part--row" style="display:grid;grid-template-columns:repeat(12,minmax(0,1fr));column-gap:10px;width:590px;height:auto"><div id="r1c" class="so-part--rowCopy so-oi-r1c" style="grid-column:span 5;height:20px"></div><figure id="r1p" class="so-part--rowPicture so-oi-r1p" style="display:none;margin:0"></figure></li>
    <li class="so-part--row so-oi-r2r" style="display:grid;grid-template-columns:repeat(12,minmax(0,1fr));column-gap:10px;width:590px;height:auto"><div id="r2c" class="so-part--rowCopy so-oi-r2c" style="grid-column:8 / span 5;grid-row:1;height:20px"></div><figure id="r2p" class="so-part--rowPicture so-oi-r2p" style="grid-column:1 / span 7;grid-row:1;margin:0;height:30px"></figure></li>
    <li class="so-part--row" style="display:grid;grid-template-columns:repeat(12,minmax(0,1fr));column-gap:10px;width:590px;height:auto"><div style="display:contents"><div id="r3c" class="so-part--rowCopy so-oi-r3c" style="grid-column:span 5;height:20px"></div></div><figure id="r3p" class="so-part--rowPicture so-oi-r3p" style="grid-column:span 7;margin:0;height:30px"></figure></li>
  </ul>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="mixed" data-so-code="true">
  <div style="display:grid;grid-template-columns:repeat(12,minmax(0,1fr));width:590px"><div style="display:contents"><div id="m1c" class="so-part--rowCopy" style="grid-column:span 5;height:20px"></div><div class="so-part--rowPicture" style="display:none"></div></div><div style="display:contents"><div class="so-part--rowCopy" style="display:none"></div><div id="m2p" class="so-part--rowPicture" style="grid-column:span 7;height:20px"></div></div></div>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="vis" data-so-code="true">
  <ul><li style="display:flex;width:400px;height:auto"><div class="so-part--rowCopy" style="width:100px;height:20px"></div><div class="so-part--rowPicture" style="width:200px;height:20px;visibility:hidden"></div></li><li style="display:flex;width:400px;height:auto"><div id="v2c" class="so-part--rowCopy" style="width:100px;height:20px"></div><div id="v2p" class="so-part--rowPicture" style="width:200px;height:20px"></div></li></ul>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="wrapped" data-so-code="true">
  <ul><li style="display:flex;width:400px;height:auto"><div class="so-part--rowCopy" style="display:contents;visibility:hidden"><span style="display:block;width:100px;height:20px"></span></div><div class="so-part--rowPicture" style="width:200px;height:20px"></div></li><li style="display:flex;width:400px;height:auto"><div id="fo2c" class="so-part--rowCopy" style="display:contents"><span style="display:block;width:100px;height:20px"></span></div><div id="fo2p" class="so-part--rowPicture" style="width:200px;height:20px"></div></li></ul>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="cells" data-so-code="true">
  <ul><li style="display:flex;width:400px;height:auto"><div><div class="so-part--rowCopy" style="width:100px;height:20px"></div></div></li><li style="display:flex;width:400px;height:auto"><div><div id="c2c" class="so-part--rowCopy" style="width:100px;height:20px"></div></div><div><div id="c2p" class="so-part--rowPicture" style="width:200px;height:20px"></div></div></li></ul>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="zero" data-so-code="true">
  <div style="display:grid;grid-template-columns:100px 100px;width:0;height:0;overflow:visible"><div id="z1c" class="so-part--rowCopy" style="height:20px"></div><div id="z1p" class="so-part--rowPicture" style="height:20px"></div></div>
</div>
<div style="display: contents" data-so-ctx="page:p" data-so-node="feed" data-so-code="true">
  <ul>
    <li style="display:flex;width:400px;height:auto"><div id="f1c" class="so-part--rowCopy" style="width:100px;height:20px"></div></li>
    <li style="display:flex;width:400px;height:auto"><div id="f2c" class="so-part--rowCopy" style="width:100px;height:20px"></div><div id="f2p" class="so-part--rowPicture" style="width:200px;height:20px"></div></li>
  </ul>
</div>
</div><script type="module" src="/bridge.js"></script></body></html>`;

const HOST = `<!doctype html><title>host</title>
<iframe name="so-test" src="/frame" style="width:800px;height:600px;border:0;display:block"></iframe>
<script>
  window.replies = [];
  window.addEventListener('message', (e) => window.replies.push(e.data));
  window.post = (type, payload) => frames[0].postMessage({ protocolVersion: 1, sessionId: 'so-test', type, payload }, '*');
</script>`;

const hero = (part: string) => ({ ctx: 'page:p', node: 'hero', items: '', part });

describe.skipIf(!browserInstalled)('the page’s side of a code component part’s handles (#4900)', () => {
  let browser: Awaited<ReturnType<typeof chromium.launch>>;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
    page = await browser.newPage();
    const origin = 'http://code-size.test';
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/bridge.js') return route.fulfill({ contentType: 'text/javascript', body: bridge });
      if (path === '/frame') return route.fulfill({ contentType: 'text/html', body: FRAME });
      return route.fulfill({ contentType: 'text/html', body: HOST });
    });
    await page.goto(`${origin}/`);
    await page.waitForFunction(`window.replies.some((m) => m.type === 'ready')`);
  }, 20000);

  afterAll(async () => {
    await browser?.close();
  });

  /** Waits two frames in the page, so a command's effects and the next outline report have landed. */
  const settle = () =>
    page.frames()[1].evaluate(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))))`);
  const send = async (type: string, payload: unknown) => {
    await page.evaluate(`window.post(${JSON.stringify(type)}, ${JSON.stringify(payload)})`);
    await settle();
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lastReply = (type: string) => page.evaluate<any>(`window.replies.filter((m) => m.type === ${JSON.stringify(type)}).pop()?.payload`);
  /** Each element's height, by its ID. */
  const heights = (...ids: string[]) =>
    page.evaluate<number[]>(
      `(() => { const doc = frames[0].document; return ${JSON.stringify(ids)}.map((id) => Math.round(doc.getElementById(id).getBoundingClientRect().height)); })()`
    );

  beforeEach(async () => {
    await send('spacingPreview', { drag: 'd', clear: true });
    await send('mode', { mode: 'edit' });
  });

  it('measures a part only where the editor says it declares a size or spacing, and names what it measured', async () => {
    await send('track', { selected: hero('media'), hovered: null });
    expect((await lastReply('rects')).spacing).toBeNull();
    await send('track', { selected: hero('media'), hovered: null, handlesPart: true });
    const report = (await lastReply('rects')).spacing;
    expect(report).toMatchObject({ ctx: 'page:p', node: 'hero', items: '', part: 'media' });
    // As the editor reads it: the part is kept, so a report for the placement is never taken for it.
    expect(spacingOf(report)?.desc).toEqual(hero('media'));
    // A picture 300px wide, 225px tall: its own shape moves its bottom, its top holds.
    expect(report.layout.box).toMatchObject({ width: 300, height: 225 });
    // A picture: nothing it holds keeps it tall, so a shape of its own sizes it all the way down.
    expect(report.layout.size).toMatchObject({ rise: 'top', riseRatio: 'top', ratioLeast: 1 });
    // Told nothing of its size again, it is not measured.
    await send('track', { selected: hero('media'), hovered: null });
    expect((await lastReply('rects')).spacing).toBeNull();
    // A box shaped by a ratio of its own, holding 150px of content: never shorter than that (and its bottom padding).
    await send('track', { selected: hero('panel'), hovered: null, handlesPart: true });
    expect((await lastReply('rects')).spacing.layout).toMatchObject({
      box: { width: 400, height: 200 },
      size: { riseRatio: 'top', ratioLeast: 160 }
    });
    // Another part, with nothing said of its size: not measured, though the last one was.
    await send('track', { selected: hero('copy'), hovered: null });
    expect((await lastReply('rects')).spacing).toBeNull();
    // A part laid out inline is still a picture with a size of its own.
    await send('track', { selected: hero('inline'), hovered: null, handlesPart: true });
    expect((await lastReply('rects')).spacing).toMatchObject({ part: 'inline', layout: { box: { width: 120, height: 90 } } });
    // One item's part names its item.
    await send('track', {
      selected: { ctx: 'page:p', node: 'plans', items: '', part: 'card', partItem: 'p%2C1' },
      hovered: null,
      handlesPart: true
    });
    const card = (await lastReply('rects')).spacing;
    expect(card).toMatchObject({ part: 'card', partItem: 'p%2C1' });
    expect(spacingOf(card)?.desc).toEqual({ ctx: 'page:p', node: 'plans', items: '', part: 'card', partItem: 'p%2C1' });
    // Without the part, the editor's own handlesPart says nothing.
    await send('track', { selected: { ctx: 'page:p', node: 'btn', items: '' }, hovered: null, handlesPart: true });
    expect((await lastReply('rects')).spacing).not.toHaveProperty('part');
    await send('track', { selected: null, hovered: null });
  });

  it('finds how short a shape of its own can make a part, as the page lays it out', async () => {
    const least = async (part: string) => {
      await send('track', { selected: hero(part), hovered: null, handlesPart: true });
      const { size } = (await lastReply('rects')).spacing.layout;
      return [size.riseRatio, size.ratioLeast];
    };
    // What it makes before its content, its own min height (over content that spills past it), its padding (in a box
    // that clips), and nothing for a layer laid over it.
    expect(await least('before')).toEqual(['top', 200]);
    expect(await least('held')).toEqual(['top', 290]);
    expect(await least('padded')).toEqual(['top', 60]);
    expect(await least('layer')).toEqual(['top', 1]);
    // Its container stretching it back as tall as it is, or sharing out what it gives up with another box: it only grows.
    expect(await least('pulled')).toEqual(['top', 300]);
    expect(await least('shared')).toEqual(['top', 300]);
    expect(await least('deeper')).toEqual(['top', 300]);
    expect(await least('deepest')).toEqual(['top', 300]);
    expect(await least('late')).toEqual(['top', 300]);
    // A row that stretches it: no shape of its own shows as asked, so it has no shape edge.
    expect(await least('row')).toEqual([null, 0]);
    // In a box scrolled down with less room left below than it is tall, it is not tried as short as it can be (that would
    // lose the box's place): it only grows. With the room, it is.
    await page.evaluate(`frames[0].document.getElementById('scroller').scrollTop = 350`);
    expect(await least('kept')).toEqual(['top', 300]);
    await page.evaluate(`frames[0].document.getElementById('scroller').scrollTop = 1`);
    expect(await least('kept')).toEqual(['top', 1]);
    expect(await page.evaluate<number>(`frames[0].document.getElementById('scroller').scrollTop`)).toBe(1);
    await send('track', { selected: null, hovered: null });
  });

  it('never moves a box it sits in that is scrolled down, trying copies of different sizes', async () => {
    // Not scrolled, a part marked on two boxes of different sizes is tried.
    await send('track', { selected: hero('twin'), hovered: null, handlesPart: true });
    expect((await lastReply('rects')).spacing.layout.size).toMatchObject({ riseRatio: 'top', ratioLeast: 1 });
    // Scrolled down with 40px left below, any one size tried on both would take more from the larger: not tried.
    await page.evaluate(`frames[0].document.getElementById('twins').scrollTop = 200`);
    await send('track', { selected: hero('twin'), hovered: null, handlesPart: true });
    expect((await lastReply('rects')).spacing.layout.size).toMatchObject({ rise: null, riseRatio: null, ratioLeast: 0 });
    expect(await page.evaluate<number>(`frames[0].document.getElementById('twins').scrollTop`)).toBe(200);
    await send('track', { selected: null, hovered: null });
  });

  it('shows a drag on the part’s own elements alone, and puts them back', async () => {
    expect(await heights('media', 'stray', 'other')).toEqual([225, 30, 30]);
    await send('spacingPreview', { drag: 'd', desc: hero('media'), media: null, decls: [['aspect-ratio', '1/1']] });
    // Not the same marker in content placed in its slot, nor another placement's part.
    expect(await heights('media', 'stray', 'other')).toEqual([300, 30, 30]);
    // A part its author marked with data-so-part, found by the marker.
    await send('spacingPreview', { drag: 'd', desc: hero('inline'), media: null, decls: [['aspect-ratio', '2/1']] });
    expect(await heights('inline', 'media')).toEqual([60, 225]);
    await send('spacingPreview', { drag: 'd', desc: hero('copy'), media: null, decls: [['max-width', '100px']] });
    expect(await heights('media')).toEqual([225]);
    expect(await page.evaluate<number>(`Math.round(frames[0].document.getElementById('copy').getBoundingClientRect().width)`)).toBe(100);
    await send('spacingPreview', { drag: 'd', clear: true });
    expect(await page.evaluate<number>(`Math.round(frames[0].document.getElementById('copy').getBoundingClientRect().width)`)).toBe(400);
  });

  it('reports the gaps a part lays its content out with, and shows its padding and gap drags on it', async () => {
    await send('track', { selected: hero('actions'), hovered: null, handlesPart: true });
    expect((await lastReply('rects')).spacing).toMatchObject({ part: 'actions', layout: { kind: 'flex', columnGap: 8 } });
    const left = (id: string) =>
      page.evaluate<number>(`Math.round(frames[0].document.getElementById(${JSON.stringify(id)}).getBoundingClientRect().left)`);
    const gapAt = async () => (await left('second')) - (await left('first'));
    expect(await gapAt()).toBe(58);
    await send('spacingPreview', { drag: 'd', desc: hero('actions'), media: null, decls: [['column-gap', '20px']] });
    expect(await gapAt()).toBe(70);
    const [before] = await heights('copy');
    await send('spacingPreview', { drag: 'd', desc: hero('copy'), media: null, decls: [['padding-block-start', '30px']] });
    expect(await heights('copy')).toEqual([before + 30]);
    await send('spacingPreview', { drag: 'd', clear: true });
    expect(await gapAt()).toBe(58);
    expect(await heights('copy')).toEqual([before]);
    await send('track', { selected: null, hovered: null });
  });

  it('measures a split between two repeated parts in one row: the item asked for, else the first showing both (#5623)', async () => {
    const box = (id: string) =>
      page.evaluate<{ x: number; width: number }>(
        `(() => { const r = frames[0].document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: r.x, width: r.width }; })()`
      );
    const rowsFor = async (node: string, handleRows: unknown, extra: Record<string, unknown> = {}) => {
      await send('track', { selected: { ctx: 'page:p', node, items: '', ...extra }, hovered: null, handleRows });
      return (await lastReply('rects')).handleRows;
    };
    const ask = (item = '') => [{ between: ['rowCopy', 'rowPicture'], item }];
    // The first row hides its picture: the second, which shows its picture first, is the first showing both.
    const first = (await rowsFor('alt', ask()))['rowCopy,rowPicture'];
    expect(first.a.box).toMatchObject(await box('r2c'));
    expect(first.b.box).toMatchObject(await box('r2p'));
    expect(first.a.box.x).toBeGreaterThan(first.b.box.x);
    // Laid out by the row's own box, a part of its own, with its grid's tracks; the item as a part picked in it names it.
    expect(first.holder.cols).toHaveLength(12);
    expect(first).toMatchObject({ holderPart: 'row', item: 'r%2C2' });
    // The selection's own part and item are not the row asked for.
    expect((await rowsFor('alt', ask(), { part: 'rowCopy', partItem: 'r3' }))['rowCopy,rowPicture'].item).toBe('r%2C2');
    // The item asked for: its row alone, through a box that lays out nothing of its own; none where it hides one of the two.
    const third = (await rowsFor('alt', ask('r3')))['rowCopy,rowPicture'];
    expect(third.a.box).toMatchObject(await box('r3c'));
    expect(third.b.box).toMatchObject(await box('r3p'));
    expect(third).toMatchObject({ holderPart: 'row', item: 'r3' });
    expect(third.holder.cols).toHaveLength(12);
    expect(await rowsFor('alt', ask('r1'))).toEqual({});
    expect(await rowsFor('alt', ask('gone'))).toEqual({});
    // A list whose rows the page names no items for: the two are paired by the box laying them out.
    const feed = (await rowsFor('feed', ask()))['rowCopy,rowPicture'];
    expect(feed.a.box).toMatchObject(await box('f2c'));
    expect(feed.b.box).toMatchObject(await box('f2p'));
    expect(feed.holder.inner.width).toBe(400);
    expect(feed.item).toBeUndefined();
    expect(feed.holderPart).toBeUndefined();
    // Each answer says what it was asked for.
    expect(first.asked).toBe('');
    expect(third.asked).toBe('r3');
    // Two items' parts that one grid happens to lay side by side (each row laid out as its children) are no row.
    expect(await rowsFor('mixed', ask())).toEqual({});
    // A part hidden but kept in the layout (visibility: hidden) does not show: the next row is the first showing both.
    const vis = (await rowsFor('vis', ask()))['rowCopy,rowPicture'];
    expect(vis.a.box).toMatchObject(await box('v2c'));
    expect(vis.b.box).toMatchObject(await box('v2p'));
    // A box laying them out that has no size of its own is no holder, and the rest of the report still comes.
    const zero = (await rowsFor('zero', ask()))['rowCopy,rowPicture'];
    expect(zero.a.box).toMatchObject(await box('z1c'));
    expect(zero.holder).toBeUndefined();
    // A part laid out as its children shows where they do: one whose children are hidden does not.
    const wrapped = (await rowsFor('wrapped', ask()))['rowCopy,rowPicture'];
    expect(wrapped.b.box).toMatchObject(await box('fo2p'));
    expect(wrapped.a.box.y).toBe(wrapped.b.box.y);
    expect(wrapped.a.box.width).toBe(100);
    // Each in a cell of its own within the row: still that row's two, with no one box laying them out.
    const cells = (await rowsFor('cells', ask()))['rowCopy,rowPicture'];
    expect(cells.a.box).toMatchObject(await box('c2c'));
    expect(cells.b.box).toMatchObject(await box('c2p'));
    expect(cells.holder).toBeUndefined();
    // Malformed asks are left out; none asked, none reported.
    const sparse = new Array(2);
    sparse[1] = 'rowPicture';
    expect(
      await rowsFor('alt', [
        { between: ['rowCopy', 'rowCopy'] },
        { between: ['<x>', 'rowPicture'] },
        { between: ['rowCopy'] },
        { between: sparse },
        { between: ['rowCopy', 'rowPicture'], item: 7 }
      ])
    ).toBeUndefined();
    await send('track', { selected: { ctx: 'page:p', node: 'alt', items: '' }, hovered: null });
    expect((await lastReply('rects')).handleRows).toBeUndefined();
  });

  it('measures the parts a split names, with the grid’s tracks, and shows a drag of its variable on its part', async () => {
    const width = (id: string) =>
      page.evaluate<number>(`Math.round(frames[0].document.getElementById(${JSON.stringify(id)}).getBoundingClientRect().width)`);
    await send('track', {
      selected: { ctx: 'page:p', node: 'hero', items: '' },
      hovered: null,
      handleParts: ['lhs', 'rhs', 'split', 'gone', '<x>']
    });
    const parts = (await lastReply('rects')).handleParts;
    expect(Object.keys(parts).sort()).toEqual(['lhs', 'rhs', 'split']);
    expect(parts.lhs).toMatchObject({ box: { width: 240, height: 40 }, rtl: false });
    expect(parts.rhs.box.x - parts.lhs.box.x).toBe(250);
    expect(parts.split.cols).toHaveLength(12);
    expect(parts.split.cols[1][0] - parts.split.cols[0][0]).toBe(50);
    // Nothing named, nothing measured.
    await send('track', { selected: { ctx: 'page:p', node: 'hero', items: '' }, hovered: null });
    expect((await lastReply('rects')).handleParts).toBeUndefined();
    // The variable a split drag writes, on its part: a number, never the theme contract's.
    await send('spacingPreview', { drag: 'd', desc: hero('split'), media: null, decls: [['--split', '7']] });
    expect(await width('lhs')).toBe(340);
    const shown = () =>
      page.evaluate<string>(`[...frames[0].document.querySelectorAll('style[data-so-spacing]')].map((s) => s.textContent).join('')`);
    expect(await shown()).toMatch(/--split:\s*7/);
    await send('spacingPreview', { drag: 'd', desc: hero('split'), media: null, decls: [['--split', 'calc(9)']] });
    expect(await width('lhs')).toBe(240);
    expect(await shown()).not.toMatch(/calc/);
    await send('spacingPreview', { drag: 'd', desc: hero('split'), media: null, decls: [['--so-split', '7']] });
    expect(await width('lhs')).toBe(240);
    expect(await shown()).not.toMatch(/--so-split/);
    await send('track', { selected: null, hovered: null });
  });

  it('tries where a side stands at each value of a variable, painting none of them, and says where nothing moves it', async () => {
    const styles = () => page.evaluate<number>(`frames[0].document.querySelectorAll('style[data-so-spacing]').length`);
    const marks = () => page.evaluate<number>(`frames[0].document.querySelectorAll('[data-so-edge]').length`);
    const before = await styles();
    // As strong as a code part's saved rule (three classes, important), unless the test says otherwise.
    const SAVED = { times: 3, important: true };
    const reply = async (payload: Record<string, unknown>) => {
      await send('tryEdge', { requestId: 'r', desc: { ctx: 'page:p', node: 'hero', items: '' }, weight: SAVED, ...payload });
      return lastReply('edgeTried');
    };
    // The side as the page shows it, then at each value.
    const ask = async (payload: Record<string, unknown>) => {
      const r = await reply(payload);
      return { requestId: r.requestId, shown: r.rects[0], rects: r.rects.slice(1) };
    };
    // A sheet whose top rises a site style a step (12px), less the 1px a wrapper's padding (which eases) adds back.
    const tried = await ask({ owner: 'stage', edge: 'sheet', css: '--rise', values: [0, 1, 2.5] });
    expect(tried.requestId).toBe('r');
    const tops = tried.rects.map((r: { y: number }) => r.y - tried.rects[0].y);
    expect(tops).toEqual([0, -11, -27.5]);
    expect(tried.shown).toEqual(tried.rects[0]);
    // Put back within the same task: no rule or mark left, the page as it was, and nothing set easing from a value tried.
    expect(await styles()).toBe(before);
    expect(await marks()).toBe(0);
    expect(await page.evaluate<number>(`frames[0].document.getAnimations().length`)).toBe(0);
    const top = await page.evaluate<number>(`frames[0].document.getElementById('sheet').getBoundingClientRect().y`);
    expect(top).toBe(tried.rects[0].y);
    // A side its stylesheet moves, and one a rule of the page's own pins: each value tried puts it in the same place.
    const rail = await ask({ owner: 'rail', edge: 'rail', css: '--rail', values: [10, 20] });
    expect(rail.rects.map((r: { width: number }) => r.width)).toEqual([40, 80]);
    const pinned = await ask({ owner: 'pin', edge: 'pin', css: '--pin', values: [10, 20] });
    expect(pinned.rects.map((r: { width: number }) => r.width)).toEqual([320, 320]);
    // A part the page does not show, a variable of the theme contract's, no weight to try it at: nothing measured.
    expect(await reply({ owner: 'stage', edge: 'gone', css: '--rise', values: [1] })).toMatchObject({ requestId: 'r', unmeasured: true });
    expect(await reply({ owner: 'stage', edge: 'sheet', css: '--so-rise', values: [1] })).toMatchObject({ unmeasured: true });
    expect(await reply({ owner: 'rail', edge: 'rail', css: '--rail', values: [1], weight: null })).toMatchObject({ unmeasured: true });
    // A variable a site style holds `!important` with four classes: over a saved rule of three it holds the side still,
    // as it would hold a save; a saved rule of five would win. Not important, a saved rule loses to it however strong.
    const widths = async (weight: { times: number; important: boolean }) =>
      (await ask({ owner: 'fixed', edge: 'fixed', css: '--fixed', values: [10, 30], weight })).rects.map((r: { width: number }) => r.width);
    expect(await widths(SAVED)).toEqual([100, 100]);
    expect(await widths({ times: 5, important: true })).toEqual([20, 60]);
    expect(await widths({ times: 5, important: false })).toEqual([100, 100]);
    expect(await marks()).toBe(0);
    expect(await styles()).toBe(before);
    // A drag's preview is as strong as the saved rule too, on every copy: a copy a site style pins stays put while it
    // shows, as it will once saved. The drag's own tries beat its preview, and say where the side shows meanwhile.
    const railWidth = () => page.evaluate<number>(`frames[0].document.querySelector('.so-part--rail').getBoundingClientRect().width`);
    const fixedWidth = () => page.evaluate<number>(`frames[0].document.querySelector('.so-part--fixed').getBoundingClientRect().width`);
    const preview = (drag: string, part: string, css: string, value: string) =>
      send('spacingPreview', {
        drag,
        desc: { ctx: 'page:p', node: 'hero', items: '', part },
        media: null,
        decls: [[css, value]],
        weight: SAVED
      });
    // With the site's stylesheet first in <head>, as the editor's pages have it: each goes right after it.
    await page.evaluate(`(() => {
      const d = frames[0].document;
      const site = d.createElement('style');
      site.id = 'site-sheet';
      site.setAttribute('data-vite-dev-id', '/p/src/lib/siteorigin/styles/site.css');
      d.head.prepend(site);
    })()`);
    await preview('e1', 'rail', '--rail', '30');
    await preview('e2', 'fixed', '--fixed', '30');
    expect(await railWidth()).toBe(120);
    expect(await fixedWidth()).toBe(100);
    // Every time, not only the first.
    for (const values of [
      [10, 20],
      [15, 25]
    ]) {
      const during = await ask({ owner: 'rail', edge: 'rail', css: '--rail', values });
      expect(during.shown.width).toBe(120);
      expect(during.rects.map((r: { width: number }) => r.width)).toEqual(values.map((v) => v * 4));
    }
    expect(await railWidth()).toBe(120);
    // A copy drawn while the drag holds still takes the value too.
    await page.evaluate(`(() => {
      const d = frames[0].document;
      const rail = d.querySelector('.so-part--rail');
      // Drawn new, not copied, so it carries no mark of its own.
      const copy = d.createElement('div');
      copy.className = 'so-part--rail';
      copy.style.cssText = rail.style.cssText;
      copy.id = 'rail-copy';
      rail.after(copy);
    })()`);
    await page.evaluate(`new Promise((r) => frames[0].requestAnimationFrame(() => frames[0].requestAnimationFrame(r)))`);
    expect(await page.evaluate<number>(`frames[0].document.getElementById('rail-copy').getBoundingClientRect().width`)).toBe(120);
    await send('spacingPreview', { drag: 'e1', clear: true });
    await send('spacingPreview', { drag: 'e2', clear: true });
    expect(await railWidth()).toBe(40);
    expect(await marks()).toBe(0);
    await page.evaluate(`(() => {
      const d = frames[0].document;
      d.getElementById('rail-copy').remove();
      d.getElementById('site-sheet').remove();
    })()`);
    expect(await styles()).toBe(before);
    // A value that shortens what a box scrolls is not read (the scroll moved the side, not the value), the values after
    // it are read at the scroll as it was, and the box is left scrolled where it was.
    const scrolled = () => page.evaluate<number>(`frames[0].document.getElementById('window').scrollTop`);
    await page.evaluate(`frames[0].document.getElementById('window').scrollTop = 150`);
    const tall = await ask({ owner: 'tall', edge: 'tall', css: '--tall', values: [300, 120, 400] });
    expect(tall.rects[1]).toBeNull();
    expect(tall.rects[2].y).toBe(tall.rects[0].y);
    expect(tall.rects[2].height).toBe(400);
    expect(await scrolled()).toBe(150);
    // A transition under way in the placement would be cut short by holding it: nothing is tried until it ends.
    await page.evaluate(`frames[0].document.getElementById('stage').style.setProperty('--rise', '4')`);
    expect(await reply({ owner: 'stage', edge: 'sheet', css: '--rise', values: [0] })).toMatchObject({ unmeasured: true });
    await page.evaluate(`(() => {
      const d = frames[0].document;
      d.getElementById('stage').style.setProperty('--rise', '0');
      d.getAnimations().forEach((a) => a.finish());
    })()`);
  });

  it('flags each split part something scales, rotates or zooms, leaving the rest measured, and a flat depth move alone', async () => {
    const track = async () => {
      await send('track', {
        selected: { ctx: 'page:p', node: 'hero', items: '' },
        hovered: null,
        handleParts: ['lhs', 'rhs', 'split', 'actions']
      });
      return (await lastReply('rects')).handleParts;
    };
    // Which of them the page flagged as drawn at another size than its tracks and gaps.
    const flagged = async () =>
      Object.entries(await track())
        .filter(([, p]) => (p as { distorted?: boolean }).distorted)
        .map(([id]) => id)
        .sort();
    /** Adds to an element's own style: a part by its ID, or the section holding them all. */
    const style = (id: string, css: string) =>
      page.evaluate(`(() => {
        const doc = frames[0].document;
        const el = ${JSON.stringify(id)} === 'section' ? doc.getElementById('split').parentElement : doc.getElementById(${JSON.stringify(id)});
        el.style.cssText += ';' + ${JSON.stringify(css)};
      })()`);
    const reset = () =>
      page.evaluate(`(() => {
        const doc = frames[0].document;
        doc.getElementById('split').parentElement.style.cssText = '';
        doc.getElementById('split').style.removeProperty('scale');
        for (const p of ['transform', 'rotate', 'zoom', 'translate', 'perspective', 'transform-style'])
          doc.getElementById('split').style.removeProperty(p);
        for (const id of ['lhs', 'rhs']) for (const p of ['scale', 'transform', 'translate']) doc.getElementById(id).style.removeProperty(p);
      })()`);
    try {
      // Moved only, or toward the viewer with no perspective to scale it: drawn at its CSS pixels, measured as before.
      for (const css of ['transform: translateX(12px)', 'transform: translateZ(1px)', 'translate: 0 0 40px']) {
        await style('section', css);
        expect(await flagged(), css).toEqual([]);
        await reset();
      }
      expect((await track()).actions.inner).toBeDefined();
      // The part holding a split scaled, rotated or zoomed: it and its two parts, and nothing else on the placement.
      for (const css of ['scale: 0.92', 'transform: scale(0.92)', 'transform: rotate(2deg)', 'rotate: 1deg', 'zoom: 0.9']) {
        await style('split', css);
        const parts = await track();
        expect(Object.keys(parts).sort(), css).toEqual(['actions', 'lhs', 'rhs', 'split']);
        expect(await flagged(), css).toEqual(['lhs', 'rhs', 'split']);
        expect(parts.split.cols, css).toBeUndefined();
        expect(parts.actions.inner, css).toBeDefined();
        await reset();
      }
      // One part alone: just it.
      await style('rhs', 'scale: 0.9');
      expect(await flagged()).toEqual(['rhs']);
      await reset();
      // Moved toward the viewer under a perspective, which draws it larger: flagged, below the perspective only.
      await style('section', 'perspective: 500px');
      await style('split', 'transform: translateZ(40px)');
      expect(await flagged()).toEqual(['lhs', 'rhs', 'split']);
      await reset();
      await style('split', 'perspective: 500px');
      await style('rhs', 'translate: 0 0 40px');
      expect(await flagged()).toEqual(['rhs']);
      await reset();
      // Its depth written beside a length in brackets.
      await style('section', 'perspective: 500px');
      await style('split', 'translate: 0 calc(10% + 20px) 40px');
      expect(await flagged()).toEqual(['lhs', 'rhs', 'split']);
      await reset();
      // A box that keeps what it holds flat draws a part moved toward the viewer inside it unscaled, whatever perspective
      // is above; one that keeps its 3D space lets that perspective reach it.
      await style('section', 'perspective: 500px');
      await style('rhs', 'translate: 0 0 40px');
      expect(await flagged()).toEqual([]);
      await style('split', 'transform-style: preserve-3d');
      expect(await flagged()).toEqual(['rhs']);
      await reset();
      // A far perspective in a transform: its coefficient is tiny, but it scales what is moved toward the viewer.
      await style('section', 'transform: perspective(1600px); transform-style: preserve-3d');
      await style('split', 'transform: translateZ(400px)');
      expect(await flagged()).toEqual(expect.arrayContaining(['lhs', 'rhs', 'split']));
    } finally {
      await reset();
      await send('track', { selected: null, hovered: null });
    }
  });

  it('shows a drag on one item’s part, or on every item’s, and on none for an item the page does not show', async () => {
    const plans = (partItem?: string) => ({ ctx: 'page:p', node: 'plans', items: '', part: 'card', ...(partItem ? { partItem } : {}) });
    await send('spacingPreview', { drag: 'd', desc: plans('p%2C1'), media: null, decls: [['height', '80px']] });
    expect(await heights('c1', 'c2')).toEqual([80, 40]);
    await send('spacingPreview', { drag: 'd', desc: plans(), media: null, decls: [['height', '80px']] });
    expect(await heights('c1', 'c2')).toEqual([80, 80]);
    await send('spacingPreview', { drag: 'd', desc: plans('gone'), media: null, decls: [['height', '80px']] });
    expect(await heights('c1', 'c2')).toEqual([40, 40]);
  });

  it('hands a part’s preview over to the saved change once the page shows it', async () => {
    await send('spacingPreview', { drag: 'd', desc: hero('media'), media: null, decls: [['aspect-ratio', '1/1']] });
    const revision = await page.evaluate<number>(`window.replies.at(-1).revision`);
    await send('spacingPreview', { drag: 'd', handoff: revision });
    // Until the page's stylesheet shows the saved shape, the preview stays.
    await page.waitForTimeout(200);
    expect(await page.evaluate<number>(`frames[0].document.querySelectorAll('style[data-so-spacing]').length`)).toBe(1);
    expect(await heights('media')).toEqual([300]);
    // The page's own stylesheet now gives the part that shape: the preview steps aside for it.
    await page.evaluate(
      `(() => { const s = frames[0].document.createElement('style'); s.id = 'saved'; s.textContent = '.so-part--media{aspect-ratio:1/1}'; frames[0].document.head.appendChild(s); })()`
    );
    await settle();
    await expect.poll(() => page.evaluate<number>(`frames[0].document.querySelectorAll('style[data-so-spacing]').length`)).toBe(0);
    expect(await heights('media')).toEqual([300]);
    await page.evaluate(`frames[0].document.getElementById('saved').remove()`);
  });
});
