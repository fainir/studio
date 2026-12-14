/**
 * A review edition's offline sheet (#1134): one HTML file holding every picture of the edition, with each page's title
 * and address, each picture's width and its name, the edition's ID and digest, and the note that links, menus and
 * forms only work in a live preview. Everything the edition says is shown as text, never as markup, and the file
 * loads nothing from anywhere.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { REVIEW_SHEET_NOTE, reviewSheet, reviewSheetName } from '../../src/main/review-sheet';
import type { ReviewCopy, ReviewEditionManifest } from '../../src/shared/review-edition';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const png = (what: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(what)]);

/** The whole sheet of an edition whose pictures are `images`, and whose pictures' text is `copies`, by file. */
async function reviewSheetHtml({
  manifest,
  images,
  copies = new Map()
}: {
  manifest: ReviewEditionManifest;
  images: Map<string, Buffer>;
  copies?: Map<string, ReviewCopy>;
}): Promise<string> {
  let html = '';
  for await (const chunk of reviewSheet(
    manifest,
    async (c) => images.get(c.file)!,
    async (c) => (c.copy ? copies.get(c.copy.file)! : null)
  ))
    html += chunk;
  return html;
}

function edition(): { manifest: ReviewEditionManifest; images: Map<string, Buffer>; copies: Map<string, ReviewCopy> } {
  const a = png('home desktop');
  const b = png('home tablet');
  const manifest: ReviewEditionManifest = {
    editionId: '2026-11-27T10-00-00Z-0badc0de',
    createdAt: '2026-11-27T10:00:05.000Z',
    siteName: 'Tom & Jerry’s <Books>',
    revision: 12,
    basePath: '',
    routes: [
      { route: '/', title: 'Home "first"' },
      { route: '/a/<script>alert(1)</script>/', title: '<img src=x onerror=alert(1)>' }
    ],
    widths: [
      { label: 'Wide <desk>', width: 1440 },
      { label: 'Tablet', width: 768 }
    ],
    captures: [
      {
        route: '/',
        width: 1440,
        status: 'captured',
        file: 'images/001-1440.png',
        height: 900,
        sha256: sha(a),
        copy: { file: 'text/001-1440.json', sha256: 'c'.repeat(64) }
      },
      {
        route: '/',
        width: 768,
        status: 'captured',
        file: 'images/001-768.png',
        height: 1400,
        sha256: sha(b),
        copy: { file: 'text/001-768.json', sha256: 'd'.repeat(64) }
      },
      {
        route: '/a/<script>alert(1)</script>/',
        width: 1440,
        status: 'unavailable',
        reason: 'assets',
        detail: 'GET https://cdn.example/x.css 404'
      },
      { route: '/a/<script>alert(1)</script>/', width: 768, status: 'unavailable', reason: 'timeout', detail: 'The page took too long.' }
    ],
    siteDigest: 'a'.repeat(64),
    contentDigest: 'b'.repeat(64)
  };
  return {
    manifest,
    images: new Map([
      ['images/001-1440.png', a],
      ['images/001-768.png', b]
    ]),
    copies: new Map<string, ReviewCopy>([
      [
        'text/001-1440.json',
        {
          blocks: [
            { type: 'heading', level: 1, text: 'Follow the covered route' },
            { type: 'text', text: 'Take the <b>lift</b> to level 2 & follow the signs.' },
            { type: 'item', list: 0, ordered: false, text: 'Step-free entrance' },
            { type: 'item', list: 0, ordered: false, text: 'Ramp at the back' },
            { type: 'item', list: 1, ordered: true, text: 'Take the lift' },
            { type: 'item', list: 1, ordered: true, text: 'Turn left' },
            { type: 'heading', level: 4, text: 'Opening hours' },
            { type: 'text', text: 'Every day, 9 to 5.' },
            { type: 'item', list: 2, ordered: false, text: 'Last item' }
          ],
          complete: true
        }
      ],
      ['text/001-768.json', { blocks: [{ type: 'text', text: 'Tablet words' }], complete: true }]
    ])
  };
}

describe('the offline review sheet', () => {
  it('puts the round and the note for reviewers near the top, as text, and the round in its title (#2138)', async () => {
    const e = edition();
    const html = await reviewSheetHtml({
      ...e,
      manifest: { ...e.manifest, round: 'Round 2: <script>alert(1)</script>', note: 'Check <b>pricing</b>.\nThen the menu.' }
    });
    const round = html.indexOf('<p class="round" dir="auto">Round 2: &#60;script&#62;alert(1)&#60;/script&#62;</p>');
    const note = html.indexOf(
      '<h2 class="label" id="note-title">From the designer</h2><p dir="auto">Check &#60;b&#62;pricing&#60;/b&#62;.\nThen the menu.</p>'
    );
    expect(round).toBeGreaterThan(html.indexOf('<h1>'));
    expect(note).toBeGreaterThan(round);
    expect(html.indexOf('<nav')).toBeGreaterThan(note);
    expect(html).toContain(
      '<title>Review of Tom &#38; Jerry’s &#60;Books&#62;, Round 2: &#60;script&#62;alert(1)&#60;/script&#62; (2026-11-27T10-00-00Z-0badc0de)</title>'
    );
    expect(html).not.toContain('<script');
    // The reply asks for an answer to the note, and leads back to it.
    expect(html).toContain('<li>Answer <a href="#note">the designer’s note</a>.</li>');
    // With neither, nothing stands in their place.
    const bare = await reviewSheetHtml(e);
    expect(bare).not.toContain('class="round"');
    expect(bare).not.toContain('From the designer');
    expect(bare).not.toContain('href="#note"');
  });

  it('offers a file name with the round in it, cut to fit a file system (#2138)', () => {
    const editionId = '2026-11-27T10-00-00Z-0badc0de';
    expect(reviewSheetName('Tom & Jerry', { editionId })).toBe(`tom-and-jerry-review-${editionId}.html`);
    expect(reviewSheetName('Tom & Jerry', { editionId, round: 'Final sign-off / v2' })).toBe(
      `tom-and-jerry-review-final-sign-off-v2-${editionId}.html`
    );
    // Nothing of it can be in a file name.
    expect(reviewSheetName('Tom & Jerry', { editionId, round: '!!! ../ ???' })).toBe(`tom-and-jerry-review-${editionId}.html`);
    const long = reviewSheetName('の'.repeat(60), { editionId, round: 'ね'.repeat(80) });
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(255);
    expect(long).toContain('ね');
    expect(long.endsWith(`-${editionId}.html`)).toBe(true);
  });

  it('names the site, the edition, its date, revision and digest, and says what pictures cannot do', async () => {
    const html = await reviewSheetHtml(edition());
    expect(html.startsWith('<!doctype html>\n<html lang="en">')).toBe(true);
    expect(html).toContain('<h1>Tom &#38; Jerry’s &#60;Books&#62;</h1>');
    expect(html).toContain('<title>Review of Tom &#38; Jerry’s &#60;Books&#62; (2026-11-27T10-00-00Z-0badc0de)</title>');
    // The cover: the day it was made, what it pictures and the reference a reply quotes.
    expect(html).toContain('<p class="label">Website review, November 27, 2026</p>');
    expect(html).toContain('<dt>Pictured</dt><dd>2 pages at Wide &#60;desk&#62; and Tablet sizes</dd>');
    expect(html).toContain('<dt>Reference</dt><dd><code>2026-11-27T10-00-00Z-0badc0de</code></dd>');
    // The reply's reference, and the technical record: the time, the revision and the digest.
    expect(html).toContain('<p><code class="ref">2026-11-27T10-00-00Z-0badc0de</code></p>');
    expect(html).toContain('<dt>Made</dt><dd>November 27, 2026, 10:00 UTC</dd>');
    expect(html).toContain('<dt>Project revision</dt><dd>12</dd>');
    expect(html).toContain(`<dt>Content digest</dt><dd><code>${'b'.repeat(64)}</code></dd>`);
    expect(html).toContain(REVIEW_SHEET_NOTE);
    expect(REVIEW_SHEET_NOTE).toMatch(/links, menus and forms .* live preview/i);
  });

  it('shows every page in order with its title and address, each width by its name, and the pictures it holds', async () => {
    const { manifest, images } = edition();
    const html = await reviewSheetHtml({ manifest, images });
    // In the edition's order, linked from the list of pages at the top.
    expect(html.indexOf('id="page-1"')).toBeLessThan(html.indexOf('id="page-2"'));
    expect(html).toContain(
      '<li><a href="#page-1"><span class="n" aria-hidden="true">1</span> <span class="t">Home &#34;first&#34;</span> <span class="r">/</span></a></li>'
    );
    // Each picture under its page, its width's name and its width, held at the top while it scrolls past.
    expect(html).toContain(
      '<figcaption><span class="of">Home &#34;first&#34;</span> <strong>Wide &#60;desk&#62;</strong> <span>1440&#160;px wide</span></figcaption>'
    );
    expect(html).toContain('<strong>Tablet</strong> <span>768&#160;px wide</span>');
    // Each page's number, title and address, as text.
    expect(html).toContain(
      '<p class="label">Page 1 of 2</p><h2 id="page-1-title">Home &#34;first&#34;</h2><code class="route" title="Address">/</code>'
    );
    expect(html).toContain('<code class="route" title="Address">/a/&#60;script&#62;alert(1)&#60;/script&#62;/</code>');
    // A picture's description carries its page's title, escaped.
    expect(html).toContain('alt="Home &#34;first&#34;, Wide &#60;desk&#62;, 1440 pixels wide"');
    // Each picture's own bytes, at the size it was taken.
    expect(html).toContain(
      `<img src="data:image/png;base64,${images.get('images/001-1440.png')!.toString('base64')}" width="1440" height="900"`
    );
    expect(html).toContain(
      `<img src="data:image/png;base64,${images.get('images/001-768.png')!.toString('base64')}" width="768" height="1400"`
    );
    // A picture that could not be taken is said in plain words, never with its diagnostic detail.
    expect(html).toContain('Not pictured. An image, stylesheet or other file did not load.');
    expect(html).toContain('Not pictured. The page took too long to load.');
    expect(html).not.toContain('cdn.example');
  });

  it('shows what the edition says as text, runs no script, and loads nothing but the pictures it holds', async () => {
    const html = await reviewSheetHtml(edition());
    expect(html).not.toMatch(/<script|<img src=x|<desk>|<Books>/i);
    expect(html).toContain('<h2 id="page-2-title">&#60;img src=x onerror=alert(1)&#62;</h2>');
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`
    );
    // Every address in the file is one of its own pictures or a place on the sheet: a page, a picture, a page's text,
    // the list of pages, the reply or the designer's note.
    const urls = [...html.matchAll(/\b(?:src|href)="([^"]*)"/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u).toMatch(/^(data:image\/png;base64,|#page-\d+(-w\d+)?$|#text-\d+$|#pages$|#reply$|#note$)/);
    expect(html).not.toMatch(/url\(|@import|https?:\/\//);
  });

  it('gives each page its text as headings, paragraphs and lists, from the first width pictured, escaped (#1863)', async () => {
    const html = await reviewSheetHtml(edition());
    const page1 = html.slice(html.indexOf('id="page-1"'), html.indexOf('id="page-2"'));
    // After the pictures, labelled with the page and the width the text was read at.
    expect(page1.indexOf('<section class="copy" id="text-1" aria-labelledby="copy-1">')).toBeGreaterThan(page1.lastIndexOf('<figure'));
    expect(page1).toContain(
      '<h3 id="copy-1">Text of Home &#34;first&#34;</h3><p class="copy-from">As shown at Wide &#60;desk&#62; (1440&#160;px)</p>'
    );
    // The page's headings under the text's own heading (an h3): its h1 an h4, its h4 an h6. Each list its own,
    // numbered or not, closed at the end of the text too.
    expect(page1).toContain(
      '<h4>Follow the covered route</h4><p>Take the &#60;b&#62;lift&#60;/b&#62; to level 2 &#38; follow the signs.</p><ul><li>Step-free entrance</li><li>Ramp at the back</li></ul><ol><li>Take the lift</li><li>Turn left</li></ol><h6>Opening hours</h6><p>Every day, 9 to 5.</p><ul><li>Last item</li></ul></div>'
    );
    // One text per page: not the tablet's as well.
    expect(page1).not.toContain('Tablet words');
    // A page with no picture says its text was not recorded.
    const page2 = html.slice(html.indexOf('id="page-2"'));
    expect(page2).toContain('<div class="copy-body"><p class="copy-from">Not recorded, as no picture of this page could be taken.</p>');
  });

  it('takes the text from the next width when the first has none, and says when a page has none, it could not be read, or is cut short', async () => {
    const { manifest, images, copies } = edition();
    const [desk, tablet] = manifest.captures as Array<Extract<ReviewEditionManifest['captures'][number], { status: 'captured' }>>;
    const unavailable = { route: '/', width: 1440, status: 'unavailable' as const, reason: 'fonts' as const, detail: 'x' };
    const empty = { file: 'text/empty.json', sha256: 'e'.repeat(64) };
    const cut = { file: 'text/cut.json', sha256: 'f'.repeat(64) };
    copies.set(empty.file, { blocks: [], complete: true });
    copies.set(cut.file, { blocks: [{ type: 'heading', level: 1, text: 'Follow the covered route' }], complete: false });
    const sheet = (captures: ReviewEditionManifest['captures']) =>
      reviewSheetHtml({ manifest: { ...manifest, routes: manifest.routes.slice(0, 1), captures }, images, copies });
    // A group of the page's copy (its header, a tab's panel) is named in bold between the blocks around it.
    const grouped = { file: 'text/grouped.json', sha256: 'a'.repeat(64) };
    copies.set(grouped.file, {
      blocks: [
        { type: 'group', text: 'Header' },
        { type: 'text', text: 'Site menu' },
        { type: 'group', text: 'Tab: Pricing' },
        { type: 'text', text: 'Plans' }
      ],
      complete: true
    });
    expect(await sheet([{ ...desk, copy: grouped }, tablet])).toContain(
      '<p class="copy-group"><strong>Header</strong></p><p>Site menu</p><p class="copy-group"><strong>Tab: Pricing</strong></p><p>Plans</p>'
    );
    const fromTablet = (html: string) => {
      expect(html).toContain('<p class="copy-from">As shown at Tablet (768&#160;px)</p>');
      expect(html).toContain('<div class="copy-body"><p>Tablet words</p>');
    };
    fromTablet(await sheet([unavailable, tablet]));
    // The first width with any text read, past one whose text could not be read, or that read none.
    fromTablet(await sheet([{ ...desk, copy: null }, tablet]));
    fromTablet(await sheet([{ ...desk, copy: empty }, tablet]));
    expect(
      await sheet([
        { ...desk, copy: empty },
        { ...tablet, copy: empty }
      ])
    ).toContain('<p class="copy-from">No text was found in the page’s main content at Wide &#60;desk&#62; (1440&#160;px).</p>');
    expect(
      await sheet([
        { ...desk, copy: null },
        { ...tablet, copy: null }
      ])
    ).toContain('<p class="copy-from">Its text could not be read at Wide &#60;desk&#62; (1440&#160;px). The picture shows it.</p>');
    expect(await sheet([{ ...desk, copy: cut }, tablet])).toContain(
      '<h4>Follow the covered route</h4><p class="copy-from">The page has more text than this edition keeps. The picture shows all of it.</p></div>'
    );
  });

  it('reads each width’s text only until one has any', async () => {
    const { manifest, images, copies } = edition();
    const read: string[] = [];
    let html = '';
    for await (const chunk of reviewSheet(
      manifest,
      async (c) => images.get(c.file)!,
      async (c) => (read.push(c.copy!.file), copies.get(c.copy!.file)!)
    ))
      html += chunk;
    expect(html).toContain('Follow the covered route');
    expect(read).toEqual(['text/001-1440.json']);
  });

  it('lists no pages for a single page, and names a site without a name as a website', async () => {
    const { manifest, images } = edition();
    const one = { ...manifest, siteName: '  ', routes: manifest.routes.slice(0, 1), captures: manifest.captures.slice(0, 2) };
    const html = await reviewSheetHtml({ manifest: one, images });
    expect(html).not.toContain('<nav');
    expect(html).toContain('<h1>Website</h1>');
    expect(await reviewSheetHtml({ manifest, images })).toContain('<nav class="contents" id="pages" aria-labelledby="pages-title">');
  });

  it('reads each picture only when its place comes, and stops at one that fails its check', async () => {
    const { manifest, images } = edition();
    const read: string[] = [];
    const chunks = reviewSheet(
      manifest,
      async (c) => {
        read.push(c.file);
        if (c.file === 'images/001-768.png') throw new Error('changed');
        return images.get(c.file)!;
      },
      async () => null
    );
    expect((await chunks.next()).value).toContain('<h1>');
    expect(read).toEqual([]);
    await expect(
      (async () => {
        for await (const _ of chunks) void _;
      })()
    ).rejects.toThrow('changed');
    expect(read).toEqual(['images/001-1440.png', 'images/001-768.png']);
  });
});

describe('a draft in the offline review sheet (#1848)', () => {
  it('labels each draft page a draft, in the contents and at its pictures, and no published page', async () => {
    const e = edition();
    e.manifest.routes[1] = { ...e.manifest.routes[1], draft: true };
    const html = await reviewSheetHtml(e);
    const sections = html.split('<section class="page"').slice(1);
    expect(sections[0]).not.toContain('class="draft"');
    // Labelled even where its pictures could not be taken.
    expect(sections[1]).toContain('<h2 id="page-2-title">&#60;img src=x onerror=alert(1)&#62;</h2><span class="draft">Draft</span>');
    const entry = (n: number) => html.match(new RegExp(`<li><a href="#page-${n}">.*?</li>`))![0];
    expect(entry(2)).toContain('<span class="draft">Draft</span>');
    expect(entry(1)).not.toContain('class="draft"');
    expect((await reviewSheetHtml(edition())).includes('class="draft"')).toBe(false);
    // A draft whose pictures were taken is labelled as well.
    const shown = edition();
    shown.manifest.routes[0] = { ...shown.manifest.routes[0], draft: true };
    const first = (await reviewSheetHtml(shown)).split('<section class="page"')[1];
    expect(first).toContain('<span class="draft">Draft</span>');
    expect(first).toContain('<img src="data:image/png;base64,');
  });
});

describe('finding the way through the offline review sheet (#5826)', () => {
  it('offers each page’s narrowest picture, its text and the next page from its head, and the way on again after its text', async () => {
    const html = await reviewSheetHtml(edition());
    const [first, last] = html.split('<section class="page"').slice(1);
    // The narrowest width comes last here, so the head leads straight to it (shown on a phone only), then the text, then on.
    expect(first).toContain(
      '<p class="jump"><a class="near" href="#page-1-w2">Tablet picture</a> <a href="#text-1">Page text</a> <a class="on" href="#page-2">Next page: &#60;img src=x onerror=alert(1)&#62;</a></p>'
    );
    expect(first).toContain('<figure id="page-1-w2"');
    expect(first).toContain('<p class="copy-on"><a class="on" href="#page-2">Next page:');
    expect(first).toContain(
      '<p class="page-end"><a class="on" href="#page-2">Next page: &#60;img src=x onerror=alert(1)&#62;</a> <a href="#pages">All pages</a></p>'
    );
    // No picture of the last page was taken, so there is none to lead to; its way on is the reply, and after its text,
    // where the reply comes next anyway, only the list of pages is offered.
    expect(last).toContain('<p class="jump"><a href="#text-2">Page text</a> <a class="on" href="#reply">When you reply</a></p>');
    expect(last).toContain('<p class="page-end"><a href="#pages">All pages</a></p>');
  });

  it('gives a one-page sheet no page numbers or links between pages, and leads from its text to the reply', async () => {
    const { manifest, images, copies } = edition();
    const html = await reviewSheetHtml({
      manifest: { ...manifest, routes: manifest.routes.slice(0, 1), captures: manifest.captures.slice(0, 2) },
      images,
      copies
    });
    expect(html).not.toContain('Page 1 of');
    expect(html).not.toContain('class="page-end"');
    expect(html).not.toContain('<span class="of">');
    expect(html).toContain('<p class="jump"><a class="near" href="#page-1-w2">Tablet picture</a> <a href="#text-1">Page text</a></p>');
    expect(html).toContain('<p class="copy-on"><a class="on" href="#reply">When you reply</a></p>');
  });

  it('asks a reply to name only what there is more than one of, and to answer the note only when there is one', async () => {
    const { manifest, images } = edition();
    const sheet = (m: Partial<ReviewEditionManifest>) => reviewSheetHtml({ manifest: { ...manifest, ...m }, images });
    const steps = (html: string) => html.slice(html.indexOf('<h2 id="reply-title">'), html.indexOf('<code class="ref">'));
    expect(steps(await sheet({ note: 'Look' }))).toContain(
      '<ol class="steps"><li>Answer <a href="#note">the designer’s note</a>.</li><li>For each comment, say which page and which size it is about.</li><li>Include this reference'
    );
    const onePage = { routes: manifest.routes.slice(0, 1), captures: manifest.captures.slice(0, 2) };
    expect(steps(await sheet(onePage))).toContain('<li>For each comment, say which size it is about.</li>');
    const oneWidth = { widths: manifest.widths.slice(0, 1), captures: [manifest.captures[0], manifest.captures[2]] };
    expect(steps(await sheet(oneWidth))).toContain('<li>For each comment, say which page it is about.</li>');
    // With nothing to name and no note, the one thing left is said as a sentence, not a list of one.
    const one = steps(
      await sheet({ routes: manifest.routes.slice(0, 1), widths: manifest.widths.slice(0, 1), captures: manifest.captures.slice(0, 1) })
    );
    expect(one).not.toContain('<ol');
    expect(one).toContain('<p>Include this reference, so your notes are matched to exactly these pictures:</p>');
  });

  it('shows a page’s pictures at one scale only where the narrowest can still be read, and stacks them otherwise', async () => {
    const { manifest, images } = edition();
    const style = async (widths: ReviewEditionManifest['widths']) => {
      const html = await reviewSheetHtml({
        manifest: { ...manifest, widths, captures: manifest.captures.map((c, i) => ({ ...c, width: widths[i % 2].width })) },
        images
      });
      return html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    };
    // 1440 and 390: the 390 is 240px wide at one scale from a window of 964px.
    expect(
      await style([
        { label: 'Desktop', width: 1440 },
        { label: 'Phone', width: 390 }
      ])
    ).toContain('@media (min-width:964px){figure{width:var(--share)}}');
    // Close widths never share a scale below a phone's width.
    expect(
      await style([
        { label: 'Desktop', width: 1440 },
        { label: 'Tablet', width: 1200 }
      ])
    ).toContain('@media (min-width:641px){figure{width:var(--share)}}');
    // 2560 and 320: even across the sheet's widest column the 320 would be 180px, so they always stack.
    expect(
      await style([
        { label: 'Wide', width: 2560 },
        { label: 'Phone', width: 320 }
      ])
    ).not.toContain('width:var(--share)}');
  });
});
