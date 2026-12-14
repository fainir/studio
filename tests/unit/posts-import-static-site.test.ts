/**
 * Import a plain static HTML website (#4562): a folder with its home page at its top, beside its other pages,
 * stylesheets and pictures, read into pages (the home page as the old site's front page), their links between them, the
 * pictures and files they use, and the stylesheets with the fonts and pictures they use; then planned into a project
 * as one batch the engine accepts. Nothing in the folder changes, and what can't come is said.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LinkValue, ListProp, ProjectState, RichText } from '@shared/types';
import { catalogueComponent } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject, routeLanguages } from '@generator/index';
import { validateOperation, type EditOperation } from '@shared/ops';
import { redirectRecords } from '@shared/redirects';
import { pageSharing } from '@shared/sharing';
import { readStaticSite, decodePage, firstHeading, pageFiles, pageParts, stylesheetRefs } from '../../src/main/posts-import/static-site';
import { importedPageId, planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { generateSitemap } from '../../src/generator/sitemap';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { importedFolderId } from '../../src/main/posts-import/source';
import { validateState } from '@pipeline/validate';

const scratch = mkdtempSync(join(tmpdir(), 'static-site-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
/** Whether the temporary folder's volume ignores case in file names, as macOS's usually does. */
const caseless = existsSync(tmpdir().toUpperCase());

function write(root: string, rel: string, data: string | Buffer) {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), data);
}

/** A small bakery's site, as made by hand: three pages, a stylesheet importing another, a font, pictures, a PDF. */
function bakery(): string {
  const root = mkdtempSync(join(scratch, 'bakery-'));
  write(
    root,
    'index.html',
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Riverside Bakery</title>
<meta name="description" content="Fresh bread every morning.">
<link rel="stylesheet" href="css/site.css"><link rel="stylesheet" href="css/gone.css"><link rel="stylesheet" href="https://fonts.example/x.css">
<script src="js/app.js"></script></head>
<body><nav><a href="index.html">Home</a> <a href="about.html">About</a></nav>
<main><h1>Fresh bread</h1><p>See <a href="about.html">who we are</a>, our <a href="team/">team</a>, the <a href="menu.pdf">menu</a>,
<a href="missing.html">old news</a>, <a href="../outside.html">elsewhere</a> and <a href="https://example.org/">friends</a>.</p>
<img src="images/loaf.jpg" alt="A loaf"><img src="images/lost.jpg" alt="Lost"></main>
<footer><p>Footer words</p></footer></body></html>`
  );
  write(
    root,
    'about.html',
    `<html><head><title>About us</title></head><body><nav><a href="/">Home</a></nav><h1>About</h1><p>Back <a href="/">home</a> or to the <a href="team">team</a>.</p></body></html>`
  );
  write(root, 'team/index.html', `<html><body><h1>Our team</h1><p>Read our <a href="../about.html#history">history</a>.</p></body></html>`);
  write(root, 'moved.html', `<html><head><meta http-equiv="refresh" content="0; url=about.html"></head><body></body></html>`);
  write(
    root,
    'css/site.css',
    `@import "print.css";\n@font-face { font-family: Brand; src: url("../fonts/brand.woff2") format("woff2"); }\nbody { background: url(../images/hero.jpg); }\n.x { background: url(data:image/png;base64,AAAA); }`
  );
  write(root, 'css/print.css', `@media print { .no { display: none } } .y { background: url('../images/missing-bg.png') }`);
  write(root, 'fonts/brand.woff2', 'wOF2 font');
  write(root, 'images/loaf.jpg', JPEG);
  write(root, 'images/hero.jpg', JPEG);
  write(root, 'menu.pdf', '%PDF-1.4');
  write(root, 'js/app.js', 'console.log(1)');
  write(root, 'robots.txt', 'User-agent: *');
  return root;
}

/** Every file of a folder, with its bytes and when it was last changed. */
const snapshot = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const p = join(e.parentPath, e.name);
      return [p, readFileSync(p).toString('base64'), statSync(p).mtimeMs];
    })
    .sort();

const words = (body: RichText) =>
  body.map((b) => ('spans' in b ? b.spans.map((s) => s.text).join('') : 'assetId' in b ? `[${b.assetId}]` : ''));
const linksOf = (body: RichText) => body.flatMap((b) => ('spans' in b ? b.spans.flatMap((s) => (s.link ? [[s.text, s.link]] : [])) : []));

/** Apply a plan as the commit does, each picture and file standing in as a library file of its own. */
function commit(state: ProjectState, plan: ReturnType<typeof planPostImport>) {
  expect(plan.problems).toEqual([]);
  const assets = plan.media.map((m, i) => ({
    id: `a_site${i}`,
    name: m.key,
    file: m.file ? `static/assets/menu${i}-1a2b3c4d.pdf` : `static/assets/img${i}-1a2b3c4d.jpg`,
    mime: m.file ? 'application/pdf' : 'image/jpeg',
    bytes: 10,
    hash: `h${i}`,
    kind: m.file ? ('document' as const) : ('image' as const),
    createdAt: '2026-01-01T00:00:00.000Z'
  }));
  const ids = new Map(plan.media.map((m, i) => [m.key, assets[i].id]));
  const ops = planOperations(plan, ids, assets).map((op) => {
    const v = validateOperation(op);
    expect(v).toMatchObject({ ok: true });
    return (v as { op: EditOperation }).op;
  });
  return applyOperations(state, ops).state;
}

describe('reading a plain static website (#4562)', () => {
  it('brings a numbered list continued after a picture with its numbers, into the page and the website (#5978)', async () => {
    const root = mkdtempSync(join(scratch, 'pottery-'));
    write(
      root,
      'index.html',
      `<html><body><main><h1>Pinch pot</h1><ol><li>Wedge</li><li>Throw</li></ol><img src="kiln.jpg" alt="The kiln">
<ol start="3"><li>Build</li><li>Fire</li><li>Paint</li></ol><h2>Glaze</h2><ol type="a"><li>Dip</li></ol></main></body></html>`
    );
    write(root, 'kiln.jpg', JPEG);
    const state = createStarterState('blank', 'Pottery', false);
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-14'), 'skip');
    const [page] = plan.pages;
    expect(page.notes.filter((n) => /number/.test(n))).toEqual([
      'A numbered list lost its own numbers: text holds none that count down, are letters or Roman numerals, start below 0, or are beside a picture alone or in a table. Check any words that refer to them.'
    ]);
    const after = commit(state, plan);
    const lists = JSON.stringify(after.pages).match(/\{"type":"ol".*?\]\](?:,"start":\d+)?\}/g);
    expect(lists).toEqual([
      '{"type":"ol","items":[[{"text":"Wedge"}],[{"text":"Throw"}]]}',
      '{"type":"ol","items":[[{"text":"Build"}],[{"text":"Fire"}],[{"text":"Paint"}]],"start":3}',
      '{"type":"ol","items":[[{"text":"Dip"}]]}'
    ]);
    // The exported page holds the same start, which its rich text component writes on the list.
    expect([...generateProject(after)].some(([f, text]) => f.startsWith('src/') && /"?start"?:\s*3\b/.test(text))).toBe(true);
  });

  it('reads its pages, home page first, with their titles, text, links and old addresses', async () => {
    const root = bakery();
    const source = await readStaticSite(root, {});
    expect(source.kind).toBe('static-site');
    expect(source.posts).toEqual([]);
    expect(source.siteKey).toMatch(/^folder:[0-9a-f]{24}$/);
    const pages = source.pages!;
    expect(pages.map((p) => [p.from, p.title, p.slug, p.oldPath, !!p.frontPage])).toEqual([
      ['index.html', 'Riverside Bakery', 'home', '/', true],
      ['about.html', 'About us', 'about', '/about.html', false],
      ['team/index.html', 'Our team', 'team', '/team/', false]
    ]);
    const [home, about, team] = pages;
    expect(home.seo).toEqual({ description: 'Fresh bread every morning.' });
    // Its <main> alone: neither its navigation nor its footer.
    expect(words(home.body)).toEqual([
      'Fresh bread',
      'See who we are, our team, the menu, old news, elsewhere and friends.',
      expect.stringMatching(/^\[m\d+\]$/),
      expect.stringMatching(/^\[m\d+\]$/)
    ]);
    expect(linksOf(home.body)).toEqual([
      ['who we are', { type: 'page', target: 'page:html:about.html' }],
      ['team', { type: 'page', target: 'page:html:team/index.html' }],
      ['menu', { type: 'document', target: expect.stringMatching(/^m\d+$/), open: true }],
      ['friends', { type: 'url', target: 'https://example.org/' }]
    ]);
    expect(home.notes).toEqual(
      expect.arrayContaining([
        'The link “missing.html” was left as plain words: the folder has no page there.',
        'The link “../outside.html” was left as plain words: it leads outside the chosen folder.'
      ])
    );
    // A page without <main> is its body less its navigation; a link to the site's top, or a folder by its name, finds its page.
    expect(words(about.body)).toEqual(['About', 'Back home or to the team.']);
    expect(linksOf(about.body)).toEqual([
      ['home', { type: 'page', target: 'page:html:index.html' }],
      ['team', { type: 'page', target: 'page:html:team/index.html' }]
    ]);
    // Up a folder, to a section of another page: the page, its section kept until the plan knows that page's (#6265).
    expect(linksOf(team.body)).toEqual([
      ['history', { type: 'page', target: 'page:html:about.html', anchor: 'history', href: '../about.html#history' }]
    ]);
    expect(team.notes.join(' ')).not.toMatch(/opens its page at the top/);
    // The pictures and the PDF, found in the folder; the lost picture said to be missing.
    const byRef = new Map(source.media.map((m) => [m.ref, m]));
    expect(byRef.get('images/loaf.jpg')).toMatchObject({ path: join(root, 'images', 'loaf.jpg') });
    expect(byRef.get('images/lost.jpg')).toMatchObject({ problem: 'it is not in the chosen folder' });
    expect(byRef.get('/menu.pdf')).toMatchObject({ file: true, path: join(root, 'menu.pdf') });
    // The stylesheets kept, and the font and picture they use; what is missing named.
    expect(source.siteFiles!.stylesheets.map((s) => s.rel)).toEqual(['css/site.css', 'css/print.css']);
    expect(source.siteFiles!.fonts.map((s) => s.rel)).toEqual(['fonts/brand.woff2']);
    expect(source.siteFiles!.pictures.map((s) => s.rel)).toEqual(['images/hero.jpg']);
    expect(source.siteFiles!.stylesheets[0]).toMatchObject({ path: join(root, 'css', 'site.css'), stamp: expect.any(String) });
    const skipped = source.skipped.join('\n');
    expect(skipped).toContain('moved.html: it only sends visitors on to about.html, so it is not a page of its own.');
    // Kept in Assets, which the review says apart: never among what isn't imported.
    expect(skipped).not.toContain('css/site.css');
    expect(skipped).toContain('1 stylesheet a page links that isn’t in the folder (css/gone.css).');
    expect(skipped).toContain('images/missing-bg.png');
    expect(skipped).toContain('1 script (js/app.js)');
    expect(skipped).toContain(
      '2 links lead to a page or file the folder doesn’t have, or outside it (missing.html, ../outside.html): their words are kept without the link.'
    );
    expect(skipped).toContain('1 other file that no page shows or links to (robots.txt): it stays in the folder.');
  });

  it('leaves the site’s error page out, quoting its wording, and keeps ordinary pages about errors (#5970)', async () => {
    const root = mkdtempSync(join(scratch, 'error-page-'));
    write(
      root,
      'index.html',
      '<title>Pots</title><main><h1>Pots</h1><p><a href="/404.html?from=home#help">Lost</a>, <a href="404">adrift</a> or <a href="404-errors.html">curious</a>.</p></main>'
    );
    write(
      root,
      '404.html',
      '<title>Not here</title><main><h1>The pot you were <em>looking</em> for is gone</h1><p>Try the shop.</p></main>'
    );
    write(root, '404-errors.html', '<title>What a 404 error is</title><main><h1>What a 404 error is</h1><p>An article.</p></main>');
    write(root, 'guides/404.html', '<title>Guide 404</title><main><p>A numbered guide.</p></main>');
    const source = await readStaticSite(root, {});
    expect(source.pages!.map((p) => p.from)).toEqual(['index.html', '404-errors.html', 'guides/404.html']);
    expect(source.skipped).toEqual([
      '404.html: it is the old site’s not-found page, shown at an address the site doesn’t have, so it doesn’t become a page. This site has its own, worded in Site settings › Not-found page: to keep the old wording, “The pot you were looking for is gone”, type it there.'
    ]);
    // A link to it keeps its words, and says why.
    expect(words(source.pages![0].body)).toContain('Lost, adrift or curious.');
    expect(linksOf(source.pages![0].body).map(([text]) => text)).toEqual(['curious']);
    expect(source.pages![0].notes).toContain(
      'The link “/404.html?from=home#help” was left as plain words: it leads to the old site’s not-found page, which is left out.'
    );

    const state = createStarterState('blank', 'Pots', false);
    const plan = planPostImport(state, source, '2026-12-07');
    const review = postImportPreview('r', plan);
    expect(review.pages.map((p) => p.from)).not.toContain('404.html');
    expect(review.skipped.join('\n')).toContain('The pot you were looking for is gone');
    const next = commit(state, selectPlan(plan, 'skip'));
    const routes = Object.values(next.pages).map((p) => p.route);
    expect(routes.filter((r) => r.includes('404')).sort()).toEqual(['/404-errors/', '/guides/404/']);
    const live = { ...next, site: { ...next.site, baseUrl: 'https://pots.example' } };
    const sitemap = generateSitemap(live) ?? '';
    expect(sitemap).toContain('/404-errors');
    expect(sitemap).not.toContain('/404-2');
  });

  it('names an error page with no heading by its title, or alone, and lets a page at /404/ take the links to it (#5970)', async () => {
    const root = mkdtempSync(join(scratch, 'error-page-'));
    write(root, 'index.html', '<title>Pots</title><main><p><a href="/404">Lost</a></p></main>');
    write(root, '404/index.html', '<title>Room 404</title><main><p>A room.</p></main>');
    write(root, '404.html', '<title>Gone to pot</title><main><p>Sorry.</p></main>');
    // Larger than a page is read: left out all the same, without its wording.
    write(root, '404.htm', `<title>Too long</title>${' '.repeat(2 * 1024 * 1024)}`);
    // Its base address is the error page, which a link of a query alone then leads to.
    write(root, 'odd.html', '<head><title>Odd</title><base href="/404.html"></head><main><p><a href="?help=1">Help</a></p></main>');
    const source = await readStaticSite(root, {});
    expect(source.pages!.map((p) => p.from)).toEqual(['index.html', '404/index.html', 'odd.html']);
    expect(linksOf(source.pages![2].body)).toEqual([]);
    expect(source.pages![2].notes.join('\n')).toContain('it leads to the old site’s not-found page');
    expect(linksOf(source.pages![0].body)).toEqual([['Lost', expect.objectContaining({ target: 'page:html:404/index.html' })]]);
    const lines = source.skipped.join('\n');
    expect(lines).toContain('to keep the old wording, “Gone to pot”, type it there.');
    expect(lines).toMatch(/^404\.htm: .* worded in Site settings › Not-found page\.$/m);
  });

  it('says once that a linked file in the folder was not converted, with its pages, apart from what is missing (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'download-'));
    write(root, 'index.html', '<h1>Studio</h1><p><a href="classes/">Classes</a></p>');
    write(
      root,
      'classes/index.html',
      '<h1>Classes</h1><p><a download href="../media/glazes.jpg">colour card</a>, <a href="../media/Glazes.JPG">again</a> and <a href="../media/gone.jpg">old card</a>.</p><p>The <a href="../media/Caf%C3%A9.jpg">café card</a> and <a href="../media/talk.mp3">talk</a>.</p>'
    );
    write(root, 'media/glazes.jpg', JPEG);
    // Listed with its accent apart, as some computers keep a name.
    write(root, 'media/Cafe\u0301.jpg', JPEG);
    write(root, 'media/talk.mp3', 'ID3');
    const source = await readStaticSite(root, {});
    const skipped = source.skipped.join('\n');
    expect(source.skipped.filter((s) => s.includes('glazes.jpg'))).toEqual([
      'media/glazes.jpg is in the folder, but the link to it on classes/index.html was not kept: the import makes no download from a .jpg file.'
    ]);
    expect(skipped).toContain('1 link leads to a page or file the folder doesn’t have, or outside it (../media/gone.jpg)');
    expect(skipped).not.toContain('no page shows or links to');
    expect(skipped).toContain(
      'media/Cafe\u0301.jpg is in the folder, but the link to it on classes/index.html was not kept: the import makes no download from a .jpg file.'
    );
    // Its words are plain text; a kind the library takes still comes, and its link with it.
    expect(words(source.pages![1].body).join(' ')).toContain('colour card');
    expect(linksOf(source.pages![1].body)).toEqual([['talk', { type: 'document', target: expect.any(String), open: true }]]);
    expect(source.pages![1].notes).toContain(
      'The link “../media/glazes.jpg” was left as plain words: the file is in the folder, but the import makes no download from a .jpg file.'
    );
  });

  it('names every page linking an unconverted file, caps the files listed, and reads names as they decode (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'downloads-'));
    const cards = Array.from({ length: 52 }, (_, i) => `card${String(i).padStart(2, '0')}.jpg`);
    const links = cards.map((c) => `<a href="${c}">${c}</a>`).join(' ');
    write(
      root,
      'index.html',
      `<h1>Cards</h1><p>${links} <a href="card00.jpg/">folder</a> <a href="card01.jpg/.">dot</a> <a href="menu%2Epdf">menu</a> <a href="menu.pdf/.">dotted</a> <a href="menu.pdf/">no menu</a></p>`
    );
    write(root, 'more.html', '<h1>More</h1><p><a href="card00.jpg">first</a></p>');
    for (const c of cards) write(root, c, JPEG);
    write(root, 'menu.pdf', '%PDF-1.4');
    const source = await readStaticSite(root, {});
    const kept = source.skipped.filter((s) => s.includes('.jpg is in the folder'));
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe(
      'card00.jpg is in the folder, but the links to it on index.html, more.html were not kept: the import makes no download from a .jpg file.'
    );
    expect(source.skipped).toContain('2 more linked files are in the folder too, and the links to them were not kept.');
    // An address with a slash or a dot after the name asks for a folder, which there is none of.
    expect(source.skipped.join('\n')).toContain(
      '4 links lead to a page or file the folder doesn’t have, or outside it (card00.jpg/, card01.jpg/., menu.pdf/., menu.pdf/)'
    );
    expect(source.media.find((m) => m.file)?.path).toBe(join(root, 'menu.pdf'));
    expect(source.skipped.join('\n')).not.toContain('.pdf file');
    expect(linksOf(source.pages![0].body)).toEqual([['menu', { type: 'document', target: expect.any(String), open: true }]]);
  });

  it('brings the very file an escaped address names, whatever its name holds (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'escaped-'));
    write(root, 'index.html', '<h1>Menus</h1><p><a href="menu%23summer%2Epdf">summer</a> <a href="price%2520list.pdf">prices</a></p>');
    for (const name of ['menu#summer.pdf', 'price%20list.pdf', 'price list.pdf']) write(root, name, '%PDF-1.4');
    const source = await readStaticSite(root, {});
    expect(source.media.map((m) => m.path)).toEqual([join(root, 'menu#summer.pdf'), join(root, 'price%20list.pdf')]);
  });

  it('keeps a link to a page whose address a file only nearly names, or a folder’s own page has (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'pages-'));
    write(root, 'index.html', '<h1>Home</h1><p><a href="help">help</a> <a href="team">team</a></p>');
    write(root, 'help.html', '<h1>Help</h1>');
    write(root, 'team/index.html', '<h1>Team</h1>');
    const source = await readStaticSite(root, {}, undefined, {
      key: 'zip:pages',
      label: 'pages',
      name: 'pages.zip',
      left: ['HELP', 'team']
    });
    expect(linksOf(source.pages![0].body)).toEqual([
      ['help', { type: 'page', target: 'page:html:help.html' }],
      ['team', { type: 'page', target: 'page:html:team/index.html' }]
    ]);
    expect(source.skipped.join('\n')).not.toContain('was not kept');
  });

  it('takes a project’s page over a file only nearly named, and an exact file over a page its name leaves the ending off (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'precedence-'));
    write(root, 'index.html', '<h1>Home</h1><p><a href="/license">license</a> <a href="menu.pdf">menu</a></p><img src="images/hero.jpg">');
    write(root, 'menu.pdf.html', '<h1>Menu page</h1>');
    write(root, 'menu.pdf', '%PDF-1.4');
    write(root, 'LICENSE', 'MIT');
    write(root, 'css.html', '<link rel="stylesheet" href="css/gone.css"><h1>Styles</h1>');
    const pages = { p_license: { id: 'p_license', route: '/license/' } };
    const source = await readStaticSite(root, pages, undefined, {
      key: 'zip:precedence',
      label: 'precedence',
      name: 'precedence.zip',
      left: ['images/Hero.JPG', 'css/gone.css']
    });
    expect(linksOf(source.pages![0].body).map(([text, link]) => [text, (link as { type: string }).type])).toEqual([
      ['license', 'page'],
      ['menu', 'document']
    ]);
    expect(source.media.find((m) => m.ref === 'images/hero.jpg')).toMatchObject({
      problem: 'it could not be extracted from the ZIP file'
    });
    expect(source.skipped.join('\n')).not.toContain('css/gone.css');
  });

  it('lets no skipped file that is only nearly named override a link or hide a missing stylesheet (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'nearly-'));
    write(
      root,
      'index.html',
      '<link rel="stylesheet" href="theme%2520main.css"><h1>Home</h1><p><a href="/license">license</a> <a href="/menu.pdf">menu</a></p>'
    );
    write(root, 'public/menu.pdf', '%PDF-1.4');
    const source = await readStaticSite(root, { p_license: { id: 'p_license', route: '/license/' } }, undefined, {
      key: 'zip:nearly',
      label: 'nearly',
      name: 'nearly.zip',
      left: ['LICENSE', 'MENU.PDF', 'theme main.css']
    });
    expect(linksOf(source.pages![0].body).map(([text, link]) => [text, (link as { type: string }).type])).toEqual([
      ['license', 'page'],
      ['menu', 'document']
    ]);
    expect(source.media.find((m) => m.file)?.path).toBe(join(root, 'public', 'menu.pdf'));
    expect(source.skipped.join('\n')).toContain('isn’t in the ZIP file (theme%20main.css)');
  });

  it.skipIf(caseless)('takes the file spelled as the link is, and guesses between none that differ in capitals (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'capitals-'));
    write(root, 'index.html', '<h1>Cards</h1><p><a href="card.jpg">one</a> <a href="CARD.jpg">neither</a></p>');
    write(root, 'Card.jpg', JPEG);
    write(root, 'card.jpg', JPEG);
    const skipped = (await readStaticSite(root, {})).skipped.join('\n');
    expect(skipped).toContain('card.jpg is in the folder, but the link to it on index.html was not kept');
    expect(skipped).not.toContain('Card.jpg is in the folder');
    expect(skipped).toContain('1 link leads to a page or file the folder doesn’t have, or outside it (CARD.jpg)');
  });

  it('accounts for links in captions, to files a ZIP file did not give, and at a project page’s address (#5979)', async () => {
    const root = mkdtempSync(join(scratch, 'elsewhere-'));
    write(
      root,
      'index.html',
      '<h1>Cards</h1><figure><img src="glazes.jpg"><figcaption><a href="glazes.jpg">Colour card</a>, <a href="list.pdf">list</a></figcaption></figure>' +
        '<p><a href="big.jpg">big</a> <a href="Glazes.JPG.bak">old</a> <a href="huge.pdf">huge</a> <a href="/license">license</a> <a href="guide">guide</a></p><img src="big.jpg">'
    );
    write(root, 'glazes.jpg', JPEG);
    write(root, 'list.pdf', '%PDF-1.4');
    write(root, 'license', 'MIT');
    write(root, 'guide.html', '<h1>Guide</h1>');
    const pages = { p_license: { id: 'p_license', route: '/license/' } };
    const source = await readStaticSite(root, pages, undefined, {
      key: 'zip:cards',
      label: 'cards',
      name: 'cards.zip',
      left: ['big.jpg', 'Glazes.JPG.bak', 'huge.pdf', 'guide']
    });
    const skipped = source.skipped.join('\n');
    const line = (file: string, why: string) => `${file} is in the ZIP file, but the link to it on index.html was not kept: ${why}.`;
    expect(source.skipped).toContain(line('glazes.jpg', 'the import makes no download from a .jpg file'));
    expect(source.skipped).toContain(line('list.pdf', 'a picture’s caption keeps no links'));
    expect(source.skipped).toContain(line('license', 'the import makes no download from a file without an extension'));
    for (const file of ['big.jpg', 'Glazes.JPG.bak', 'huge.pdf', 'guide'])
      expect(source.skipped).toContain(line(file, 'it could not be extracted'));
    expect(skipped).not.toContain('doesn’t have');
    expect(skipped).not.toContain('no page shows or links to');
    expect(linksOf(source.pages![0].body)).toEqual([]);
    expect(source.media.find((m) => m.ref === 'big.jpg')).toMatchObject({ problem: 'it could not be extracted from the ZIP file' });
    expect(source.media.find((m) => m.ref === 'big.jpg')!.notFound).toBeUndefined();
    expect(source.pages![0].notes).toContain(
      'The link “list.pdf” was left as plain words: the file is in the ZIP file, but a picture’s caption keeps no links.'
    );
  });

  it('leaves a Webflow code export’s collection templates out, saying so, and keeps any other site’s page of that name (#5634)', async () => {
    const wf = (body: string, title = 'Hillside Notes') =>
      `<!DOCTYPE html><!--  This site was created in Webflow. https://webflow.com  --><html data-wf-page="6b1d" data-wf-site="6b1c" lang="en"><head><meta charset="utf-8"><title>${title}</title><meta content="Webflow" name="generator"></head><body>${body}<script src="/js/webflow.js"></script></body></html>`;
    const root = mkdtempSync(join(scratch, 'webflow-'));
    write(root, 'index.html', wf('<h1>Hillside Notes</h1><p>The newsletter of a community garden.</p>'));
    write(root, 'about.html', wf('<h1>About</h1><p>We grow vegetables. Read <a href="detail_notes.html">our notes</a>.</p>', 'About'));
    write(root, 'detail_notes.html', wf('<h1 class="w-dyn-bind-empty"></h1><div class="w-dyn-bind-empty w-richtext"></div>'));
    write(root, 'detail_tags.html', wf(''));
    // Only at the export's top: a page of that name in a folder is the site's own.
    write(root, 'shop/detail_bags.html', wf('<h1>Bags</h1>', 'Bags'));
    write(root, 'js/webflow.js', '/* webflow */');
    const source = await readStaticSite(root, {});
    expect(source.pages!.map((p) => p.from)).toEqual(['index.html', 'about.html', 'shop/detail_bags.html']);
    expect(source.skipped).toContain(
      '2 collection templates (detail_notes.html, detail_tags.html): each shows its collection’s items, which Webflow’s code export leaves out. Import each collection’s CSV export instead.'
    );
    // Its script is said once, as the pages that are kept name it; a link to a template is to no page of the site.
    expect(source.skipped.join('\n')).toContain('1 script (js/webflow.js)');
    expect(source.pages![1].notes).toContain('The link “detail_notes.html” was left as plain words: the folder has no page there.');

    // Templates take none of the places of the pages an import brings.
    const full = mkdtempSync(join(scratch, 'webflow-full-'));
    write(full, 'index.html', wf('<p>Home</p>'));
    for (let i = 1; i < 200; i++) write(full, `p${String(i).padStart(3, '0')}.html`, wf(`<p>Page ${i}</p>`));
    write(full, 'detail_notes.html', wf(''));
    write(full, 'detail_tags.html', wf(''));
    const all = await readStaticSite(full, {});
    expect(all.pages).toHaveLength(200);
    expect(all.skipped.join('\n')).not.toMatch(/more page/);
    expect(all.skipped.join('\n')).toContain('2 collection templates (detail_notes.html, detail_tags.html)');

    // A site not made in Webflow keeps a page of that name.
    const other = mkdtempSync(join(scratch, 'other-'));
    write(other, 'index.html', '<html><body><h1>Shop</h1></body></html>');
    write(other, 'detail_notes.html', '<html><head><title>Notes</title></head><body><p>Our notes.</p></body></html>');
    const plain = await readStaticSite(other, {});
    expect(plain.pages!.map((p) => p.from)).toEqual(['index.html', 'detail_notes.html']);
    expect(plain.skipped.join('\n')).not.toMatch(/template/);

    // One template is said as one.
    const one = mkdtempSync(join(scratch, 'webflow-one-'));
    write(one, 'index.html', wf('<p>Home</p>'));
    write(one, 'detail_notes.html', wf(''));
    expect((await readStaticSite(one, {})).skipped).toContain(
      '1 collection template (detail_notes.html): it shows its collection’s items, which Webflow’s code export leaves out. Import the collection’s CSV export instead.'
    );
  });

  it('changes nothing in the folder, and follows no link out of it', async () => {
    const root = bakery();
    const outside = mkdtempSync(join(scratch, 'outside-'));
    write(outside, 'secret.html', '<html><body><p>Secret</p></body></html>');
    symlinkSync(join(outside, 'secret.html'), join(root, 'secret.html'));
    symlinkSync(outside, join(root, 'elsewhere'));
    const before = snapshot(root);
    const source = await readStaticSite(root, {});
    expect(source.pages!.map((p) => p.from)).not.toContain('secret.html');
    expect(source.pages!.map((p) => p.from).join()).not.toMatch(/elsewhere/);
    expect(source.skipped).toContain('2 links to files or folders elsewhere: links are not followed.');
    expect(snapshot(root)).toEqual(before);
  });

  it('takes one page for a folder, says why a folder has no pages, and reads a page as it says it is written', async () => {
    const root = mkdtempSync(join(scratch, 'two-'));
    write(root, 'index.html', '<html><body><p>One</p></body></html>');
    write(root, 'index.htm', '<html><body><p>Two</p></body></html>');
    const source = await readStaticSite(root, {});
    expect(source.pages!.map((p) => p.from)).toEqual(['index.html']);
    expect(source.skipped).toContain('index.htm: the folder’s own page is index.html.');
    const empty = mkdtempSync(join(scratch, 'empty-'));
    write(empty, 'notes.txt', 'hi');
    await expect(readStaticSite(empty, {})).rejects.toThrow(/has no web pages \(\.html files\) in it/);
    // A page written in Latin-1 that says so, and one that doesn't.
    const latin = Buffer.concat([Buffer.from('<meta charset="iso-8859-1"><p>Caf'), Buffer.from([0xe9]), Buffer.from('</p>')]);
    expect(decodePage(latin)).toEqual({ text: expect.stringContaining('<p>Café</p>'), notUtf8: false });
    expect(decodePage(Buffer.concat([Buffer.from('<p>Caf'), Buffer.from([0xe9]), Buffer.from('</p>')])).notUtf8).toBe(true);
    // Its title from its <title>, its text from its <main>; a comment hides what it holds, and so does a script's or a
    // template's text.
    expect(pageParts('<title>A &amp; B</title><!-- <main>no</main> --><main><p>Yes</p></main>')).toMatchObject({
      title: 'A & B',
      body: '<p>Yes</p>'
    });
    expect(
      pageParts(
        '<head><script>const x = "<main>Loading</main>";</script></head><body><template><main>T</main></template><main><p>Real</p></main></body>'
      ).body
    ).toBe('<p>Real</p>');
    // A template in a template is hidden whole; a script never closed hides the rest of the page; a script's string
    // holding `<!--` hides nothing after the script.
    expect(pageParts('<template><template>a</template><main>Hidden</main></template><main><p>Shown</p></main>').body).toBe('<p>Shown</p>');
    expect(pageParts('<main><p>Shown</p></main><script>const m = "<main>Hidden</main>";').body).toBe('<p>Shown</p>');
    expect(pageParts('<script>const c = "<!--";</script><main><p>Shown</p></main>').body).toBe('<p>Shown</p>');
    // An element of the page's own whose name starts as one of those does is the page's: `<script-x>`, `<template-x>`,
    // `<main-nav>`.
    expect(pageParts('<script-x>a</script-x><template-x>b</template-x><main-nav>c</main-nav><main><p>Shown</p></main>').body).toBe(
      '<p>Shown</p>'
    );
    expect(pageParts('<body><script-x>Kept</script-x><p>Too</p></body>').body).toBe('<script-x>Kept</script-x><p>Too</p>');
    // A quoted value may hold `<` or `>` (`x-if="a < b"`): the tag still ends at its own `>`.
    expect(pageParts('<template x-if="a<b"><main>Hidden</main></template><main><p>Shown</p></main>').body).toBe('<p>Shown</p>');
    expect(pageParts('<script data-x="a<b">const m = "<main>Hidden</main>";</script><main><p>Shown</p></main>').body).toBe('<p>Shown</p>');
    expect(pageFiles('<script data-when="a>b" src="js/app.js"></script>').scripts).toEqual(['js/app.js']);
    expect(firstHeading('<h1 title="1 > 0">One</h1><h1>Two</h1>')).toBe('One');
    // A quote not after `=` is a letter of its value; and a tag's text in a quoted value is no tag.
    expect(pageParts("<template title=it's><main>Hidden</main></template><main><p>Shown</p></main>").body).toBe('<p>Shown</p>');
    expect(pageParts('<body><nav><a title="<nav>">Menu</a></nav><p>Text</p></body>').body).toBe('<p>Text</p>');
    expect(pageParts('<body><p title="<script>">Text</p><p>More</p></body>').body).toBe('<p title="<script>">Text</p><p>More</p>');
    expect(pageParts('<a title="<main>">Skip</a><main><p>Shown</p></main>').body).toBe('<p>Shown</p>');
    expect(pageParts('<body><img alt="<template>"><p>Text</p></body>').body).toBe('<img alt="<template>"><p>Text</p>');
    // A title's or a text box's text is no markup: a tag in it is none.
    expect(pageFiles('<title><a href="</title><link rel="stylesheet" href="real.css">').stylesheets).toEqual(['real.css']);
    expect(pageFiles('<textarea><style></textarea><link rel=stylesheet href=real.css>').stylesheets).toEqual(['real.css']);
    expect(pageParts('<body><textarea><nav></textarea><p>Text</p></body>').body).toBe('<textarea><nav></textarea><p>Text</p>');
    // What shows only without scripts, and a template, go from its text; what shows without scripts still names files.
    expect(pageFiles('<noscript><link rel="stylesheet" href="fallback.css"></noscript>').stylesheets).toEqual(['fallback.css']);
    // Every script, stylesheet and base address a page names, however many scripts come before them.
    expect(pageFiles('<script src=a.js></script><link rel=stylesheet href=real.css><script src=b.js></script><base href="/">')).toEqual({
      stylesheets: ['real.css'],
      scripts: ['a.js', 'b.js'],
      inline: 0,
      base: '/'
    });
    // A script written into the page counts, data for one never (#5561).
    expect(
      pageFiles(
        '<script>go()</script><script type="application/ld+json">{}</script><script type=module>x()</script><script type="application/json; charset=utf-8">{}</script><script type="text/javascript">y()</script><script type=importmap>{}</script>'
      ).inline
    ).toBe(3);
    // Two navigation bars both go; one never closed stays.
    expect(pageParts('<body><nav>A</nav><p>Text</p><nav>B</nav></body>').body).toBe('<p>Text</p>');
    expect(stylesheetRefs('a { background: url( "x.png" ) } b { background: url(y.png) }').urls).toEqual(['x.png', 'y.png']);
    // Templates nested deep, and a page of tags never closed, are read in about the time their length takes.
    const deep = `${'<template>'.repeat(20000)}x${'</template>'.repeat(20000)}<main><p>Shown</p></main>`;
    const started = performance.now();
    expect(pageParts(deep).body).toBe('<p>Shown</p>');
    for (const tag of ['<script ', '<nav>', '<head>', '<h1>', '<meta ', '<link ', '<template x="a<b">']) {
      const page = tag.repeat(100000);
      pageParts(page);
      pageFiles(page);
      firstHeading(page);
    }
    stylesheetRefs(`url(${' '.repeat(200000)}`);
    // Tags never closed whose quoted values run into the next, to the most a page may be.
    const chained = `<a x="${'<a " x="'.repeat(260000)}`;
    pageParts(chained);
    pageFiles(chained);
    stylesheetRefs('url('.repeat(200000));
    expect(performance.now() - started).toBeLessThan(3000);
    // In a folder too, `index.html` is its page before `index.htm`.
    const nested = mkdtempSync(join(scratch, 'nested-'));
    write(nested, 'index.html', '<p>Home</p>');
    write(nested, 'team/index.htm', '<p>Old</p>');
    write(nested, 'team/index.html', '<p>New</p>');
    const both = await readStaticSite(nested, {});
    expect(both.pages!.map((p) => p.from)).toEqual(['index.html', 'team/index.html']);
    expect(both.skipped).toContain('team/index.htm: the folder’s own page is team/index.html.');
  });

  it.skipIf(caseless)('takes one page of two whose names differ only in capitals', async () => {
    const root = mkdtempSync(join(scratch, 'caps-'));
    write(root, 'index.html', '<p>Home</p>');
    write(root, 'News.html', '<p>One</p>');
    write(root, 'news.html', '<p>Two</p>');
    const source = await readStaticSite(root, {});
    expect(source.pages!.map((p) => p.from)).toEqual(['index.html', 'News.html']);
    expect(source.skipped).toContain('news.html: its name differs from News.html only in capitals.');
  });

  it('reads a link of a query alone as one to its own page, and addresses from the folder its base address names', async () => {
    const root = mkdtempSync(join(scratch, 'base-'));
    write(root, 'index.html', '<p>Home</p>');
    write(root, 'about.html', '<p>Print <a href="?print=1">this page</a>.</p>');
    write(
      root,
      'team/index.html',
      '<html><head><base href="/"></head><body><p>See <a href="about.html">about</a>.</p><img src="images/logo.jpg" alt=""></body></html>'
    );
    write(root, 'images/logo.jpg', JPEG);
    const source = await readStaticSite(root, {});
    const [, about, team] = source.pages!;
    expect(linksOf(about.body)).toEqual([['this page', { type: 'page', target: 'page:html:about.html', query: '?print=1' }]]);
    expect(linksOf(team.body)).toEqual([['about', { type: 'page', target: 'page:html:about.html' }]]);
    expect(source.media.find((m) => m.ref === 'images/logo.jpg')).toMatchObject({ path: join(root, 'images', 'logo.jpg') });
  });

  it('reads a base address of `.` as its own folder, one naming a page as that page, and none from a script’s string', async () => {
    const root = mkdtempSync(join(scratch, 'bases-'));
    write(root, 'index.html', '<p>Home</p>');
    write(root, 'about.html', '<p>About</p>');
    write(root, 'blog/other.html', '<p>Other</p>');
    write(root, 'blog/dot.html', '<html><head><base href="."></head><body><p>See <a href="other.html">other</a>.</p></body></html>');
    write(
      root,
      'blog/named.html',
      '<html><head><base href="/about.html"></head><body><p>Print <a href="?print=1">it</a>.</p></body></html>'
    );
    write(root, 'blog/up.html', '<html><head><base href="../../"></head><body><p>Up</p></body></html>');
    write(
      root,
      'blog/scripted.html',
      `<html><head><script>document.write('<base href="/">');</script></head><body><p>See <a href="other.html">other</a>.</p></body></html>`
    );
    const source = await readStaticSite(root, {});
    const by = new Map(source.pages!.map((p) => [p.from, p]));
    expect(linksOf(by.get('blog/dot.html')!.body)).toEqual([['other', { type: 'page', target: 'page:html:blog/other.html' }]]);
    expect(linksOf(by.get('blog/named.html')!.body)).toEqual([['it', { type: 'page', target: 'page:html:about.html', query: '?print=1' }]]);
    expect(by.get('blog/up.html')!.notes.join(' ')).toContain('It reads its addresses from outside the chosen folder (its base address)');
    expect(linksOf(by.get('blog/scripted.html')!.body)).toEqual([['other', { type: 'page', target: 'page:html:blog/other.html' }]]);
    expect(by.get('blog/scripted.html')!.notes.join(' ')).not.toContain('base address');
  });

  it('says a stylesheet too large to keep is too large, and counts only new pages toward the most an import brings', async () => {
    const root = mkdtempSync(join(scratch, 'limits-'));
    write(root, 'index.html', '<link rel="stylesheet" href="big.css"><p>Home</p>');
    write(root, 'big.css', `body{}${' '.repeat(1024 * 1024 + 10)}`);
    for (let i = 1; i <= 200; i++) write(root, `p${String(i).padStart(3, '0')}.html`, `<p>Page ${i}</p>`);
    const source = await readStaticSite(root, {});
    const skipped = source.skipped.join('\n');
    expect(skipped).toContain('1 file the stylesheets use that is larger than the import takes (big.css: 1.0 MB)');
    expect(skipped).not.toMatch(/big\.css.*isn’t in the folder|no page shows or links to \(.*big\.css/);
    // 201 pages: the last waits for another import, which brings it once the first 200 are in the project.
    expect(source.pages).toHaveLength(200);
    expect(skipped).toContain(
      '1 more page: an import brings at most 200 new ones. Import the same folder again afterwards to bring the rest.'
    );
    const siteKey = source.siteKey!;
    const here = Object.fromEntries(
      source.pages!.map((p) => {
        const id = importedPageId(siteKey, p.postId!);
        return [id, { id, route: `/${p.slug}/` }];
      })
    );
    const next = await readStaticSite(root, here);
    expect(next.pages).toHaveLength(201);
  });
});

describe('a website’s declared colors and fonts (#5513)', () => {
  const tempSite = (files: Record<string, string>) => {
    const root = mkdtempSync(join(scratch, 'brand-'));
    for (const [rel, data] of Object.entries(files)) write(root, rel, data);
    return root;
  };
  const page = '<html><head><title>Home</title><link rel="stylesheet" href="css/site.css"></head><body><h1>Hi</h1></body></html>';

  it('reads them from its linked stylesheets, an imported one before the one importing it, and keeps the stylesheet whole', async () => {
    const root = tempSite({
      'index.html': page,
      'css/site.css': '@import "base.css";\nbody { color: #222; }',
      'css/base.css': 'body { color: #999; background-color: #fffaf0; }\n:root { --brand: #c0392b }'
    });
    const source = await readStaticSite(root, {});
    const by = Object.fromEntries((source.brandTokens ?? []).map((e) => [e.segments.join('.'), e.value]));
    expect(by).toEqual({ 'color.text': '#222222', 'color.background': '#fffaf0', 'color.brand': '#c0392b' });
    expect(source.siteFiles?.stylesheets.map((f) => f.rel)).toEqual(['css/site.css', 'css/base.css']);
  });

  it('takes a stylesheet once, where it is first reached: before the one importing it', async () => {
    const root = tempSite({
      'index.html':
        '<html><head><title>Home</title><link rel="stylesheet" href="a.css"><link rel="stylesheet" href="b.css"></head><body><h1>Hi</h1></body></html>',
      'a.css': '@import "b.css";\nbody { color: #111 }',
      'b.css': 'body { color: #222 }'
    });
    const by = Object.fromEntries(((await readStaticSite(root, {})).brandTokens ?? []).map((e) => [e.segments.join('.'), e.value]));
    expect(by['color.text']).toBe('#111111');
  });

  it('leaves a sheet imported for a media query out, and takes each sheet once where it is first reached', async () => {
    const root = tempSite({
      'index.html': page.replace('css/site.css', 'a.css'),
      'a.css':
        '@import "base.css";\n@import "override.css";\n@import url(print.css) print;\n@import "base.css";\n@import "layered.css" layer(x) supports(display: grid);',
      'base.css': 'body { color: #111 }',
      'override.css': 'body { color: #222; background-color: #eee }',
      'print.css': 'body { background-color: #000 }',
      'layered.css': ':root { --brand: #123456 }'
    });
    const by = Object.fromEntries(((await readStaticSite(root, {})).brandTokens ?? []).map((e) => [e.segments.join('.'), e.value]));
    expect(by).toEqual({ 'color.text': '#222222', 'color.background': '#eeeeee', 'color.brand': '#123456' });
    expect(
      stylesheetRefs(
        '@import "a.css" print; @import url("a.css"); @import "b.css" layer(x) supports(selector(:is(a, b))); @import "c.css" print; @import "d.css" supports(selector([x="("])) print; @import "e.css" supports(selector([x=")\\"("])) print;'
      ).conditional
    ).toEqual(['c.css', 'd.css', 'e.css']);
    // Diamonds of imports are put in order once each, the last a sheet is reached counting.
    const diamond = Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [
        `s${i}.css`,
        `@import "s${i + 1}.css"; @import "s${i + 1}.css";\nbody { color: #${String(i % 10).repeat(3)} }`
      ])
    );
    const wide = tempSite({ 'index.html': page.replace('css/site.css', 's0.css'), ...diamond, 's24.css': ':root { --brand: #abcdef }' });
    expect(((await readStaticSite(wide, {})).brandTokens ?? []).map((e) => e.value)).toEqual(['#000000', '#abcdef']);
    expect(stylesheetRefs('@import "a.css" print; @import url("b.css") screen and (min-width: 1px); @import "c.css";').conditional).toEqual(
      ['a.css', 'b.css']
    );
  });

  it('offers them in the plan and the preview, and sets them with one token.applyPreset only when applied', async () => {
    const root = tempSite({
      'index.html': page,
      'css/site.css': ':root { --brand: #c0392b } body { color: #222; font-family: Georgia, serif }'
    });
    const state = createStarterState('blank', 'Riverside Bakery', false);
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-07'), 'skip');
    expect(postImportPreview('review', plan).brandTokens?.map((t) => [t.label, t.value, t.theme])).toEqual([
      ['Primary text', '#222222', true],
      ['Body font', expect.stringContaining('Georgia'), true],
      ['Brand', '#c0392b', true]
    ]);
    // The import's operations never set a style by themselves: the review's choice adds the preset.
    expect(planOperations(plan, new Map()).some((o) => o.type === 'token.applyPreset')).toBe(false);
    const op = { type: 'token.applyPreset', styles: plan.brandTokens!.styles } as EditOperation;
    expect(applyOperations(state, [op]).state.tokens.overrides['color.brand']).toBe('#c0392b');
  });

  it('offers nothing for a site that declares nothing, a font the site can’t show, or when the plan brings no content', async () => {
    const state = createStarterState('blank', 'Riverside Bakery', false);
    const bare = tempSite({ 'index.html': page, 'css/site.css': '.x { color: red }' });
    expect((await readStaticSite(bare, {})).brandTokens).toBeUndefined();
    const web = tempSite({ 'index.html': page, 'css/site.css': 'body { font-family: "Some Webfont", serif }' });
    const plan = planPostImport(state, await readStaticSite(web, {}), '2026-12-07');
    expect(plan.brandTokens).toBeUndefined();
  });
});

describe('planning a plain static website into a project (#4562)', () => {
  it('puts its home page into Home when asked, each other page at its address, its links to the pages they become', async () => {
    const root = bakery();
    const state = createStarterState('blank', 'Riverside Bakery', false);
    const offered = planPostImport(state, await readStaticSite(root, {}), '2026-12-07');
    // The home page is offered for Home, and goes there only when asked.
    expect(offered.frontPage).toMatchObject({ title: 'Fresh bread', into: false });
    expect(offered.collection.create).toBe(false);
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-07', { frontPage: 'home' }), 'skip');
    expect(plan.frontPage).toMatchObject({ into: true });
    expect(plan.pages.map((p) => [p.from, p.route, p.redirectFrom ?? null])).toEqual([
      ['index.html', '/', null],
      ['about.html', '/about/', '/about.html'],
      ['team/index.html', '/team/', null]
    ]);
    expect(plan.siteFiles?.stylesheets.map((s) => s.rel)).toEqual(['css/site.css', 'css/print.css']);
    const after = commit(state, plan);
    const realRoot = (await import('node:fs')).realpathSync(root);
    const aboutId = importedPageId(`folder:${importedFolderId(realRoot)}`, 'about.html');
    expect(after.pages[aboutId]).toMatchObject({ route: '/about/', title: 'About', seo: { title: 'About us' } });
    const home = after.pages[after.site.homePageId];
    expect(home.importedFrom).toBe(importedPageId(`folder:${importedFolderId(realRoot)}`, 'index.html'));
    // Home's links go to the pages made, by their IDs; the old address of a page is kept working.
    expect(JSON.stringify(home.nodes)).toContain(`"target":"${aboutId}"`);
    expect(redirectRecords(after).map((r) => r.from)).toContain('/about.html');
    // The review says where it comes from and what it left out.
    const preview = postImportPreview('p1', plan);
    expect(preview.kind).toBe('static-site');
    expect(preview.siteFiles).toEqual({ stylesheets: ['css/site.css', 'css/print.css'], fonts: 1, pictures: 1 });
  });

  it('replaces Home’s sections with its home page when asked, rather than adding it below them (#5311)', async () => {
    const root = bakery();
    const state = createStarterState('business', 'Riverside Bakery', false);
    const home = state.pages[state.site.homePageId];
    const before = [...home.rootIds];
    expect(before.length).toBeGreaterThan(0);
    // Offered while Home has sections, and chosen only when asked.
    const offered = planPostImport(state, await readStaticSite(root, {}), '2026-12-07');
    expect(offered.frontPage).toMatchObject({ into: false, sections: before.length, replaceable: true });
    expect(offered.frontPage?.replace).toBeUndefined();
    // Added to Home, its sections all stay above the import.
    const added = commit(
      state,
      selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-07', { frontPage: 'home' }), 'skip')
    );
    expect(added.pages[home.id].rootIds.slice(0, before.length)).toEqual(before);
    // In their place, they go: Home keeps its ID and address, and only the import's sections are on it.
    // What Home told search engines goes with its sections, leaving the import's own.
    home.seo = { ...home.seo, title: 'Interiors by Riverside', noindex: true, canonical: 'https://interiors.example/' };
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-07', { frontPage: 'replace' }), 'skip');
    expect(plan.frontPage).toMatchObject({ into: true, sections: before.length, replaceable: true, replace: true });
    expect(plan.pages.find((p) => p.from === 'index.html')?.notes).toContain(
      `It was the old website’s front page, so it takes the place of the Home page’s ${before.length} sections.`
    );
    const after = commit(state, plan);
    const replaced = after.pages[after.site.homePageId];
    expect(after.site.homePageId).toBe(home.id);
    expect(replaced.route).toBe('/');
    expect(replaced.rootIds.length).toBeGreaterThan(0);
    expect(replaced.rootIds.filter((id) => before.includes(id))).toEqual([]);
    for (const id of before) expect(Object.hasOwn(replaced.nodes, id)).toBe(false);
    expect(replaced.title).toBe('Fresh bread');
    expect(replaced.seo.title).toBeUndefined();
    expect(replaced.seo.noindex).toBeFalsy();
    expect(replaced.seo.canonical).toBeUndefined();
    expect(replaced.seo.description).toBe('Fresh bread every morning.');
    expect(JSON.stringify(replaced.nodes)).toContain('Fresh bread');
    // The shared header and footer stay, still linking to Home.
    expect(JSON.stringify(after.site.shell.header)).toContain(home.id);
    expect(JSON.stringify(after.site.shell.footer)).toContain(home.id);
    // Its review says what goes.
    expect(postImportPreview('p1', plan).frontPage).toMatchObject({ into: true, replace: true });
  });

  it('fills an empty Home with the front page until the review says otherwise (#6261)', async () => {
    const root = bakery();
    const read = () => readStaticSite(root, {});
    const blank = createStarterState('blank', 'Riverside Bakery', false);
    const home = blank.site.homePageId;
    const plan = planPostImport(blank, await read(), '2026-12-07', { frontPage: 'default' });
    expect(plan.frontPage).toMatchObject({ into: true, sections: 0 });
    expect(plan.pages.find((p) => p.intoHome)).toMatchObject({ pageId: home, route: '/' });
    // The address it would have on its own is said, as the plan that takes that choice gives it.
    const own = planPostImport(blank, await read(), '2026-12-07');
    expect(plan.frontPage?.at).toBe(own.pages.find((p) => p.frontPage)!.route);
    // A Home with sections, or with search settings or a title of its own, is left as it is.
    const business = createStarterState('business', 'Riverside Bakery', false);
    const described = createStarterState('blank', 'Riverside Bakery', false);
    described.pages[described.site.homePageId].seo = { description: 'Bread, daily.' };
    const renamed = createStarterState('blank', 'Riverside Bakery', false);
    renamed.pages[renamed.site.homePageId].title = 'Welcome in';
    for (const state of [business, described, renamed]) {
      const kept = planPostImport(state, await read(), '2026-12-07', { frontPage: 'default' });
      expect(kept.frontPage).toMatchObject({ into: false });
      expect(kept.pages.some((p) => p.intoHome)).toBe(false);
    }
  });

  it('offers Replace Home only while Home has sections that can go (#5311)', async () => {
    const root = bakery();
    // An empty Home: adding to it is all there is.
    const blank = createStarterState('blank', 'Riverside Bakery', false);
    const empty = planPostImport(blank, await readStaticSite(root, {}), '2026-12-07', { frontPage: 'replace' });
    expect(empty.frontPage).toMatchObject({ into: true, sections: 0 });
    expect(empty.frontPage?.replaceable).toBeUndefined();
    expect(empty.frontPage?.replace).toBeUndefined();
    // A front page with nothing to put on Home never takes the place of its sections.
    const bare = mkdtempSync(join(scratch, 'bare-'));
    write(bare, 'index.html', '<html><head><title>Bare</title></head><body><script>go()</script></body></html>');
    write(bare, 'about.html', '<html><head><title>About</title></head><body><p>About</p></body></html>');
    const business = createStarterState('business', 'Riverside Bakery', false);
    const nothing = planPostImport(business, await readStaticSite(bare, {}), '2026-12-07', { frontPage: 'replace' });
    expect(nothing.frontPage?.sections).toBeGreaterThan(0);
    expect(nothing.frontPage?.replaceable).toBeUndefined();
    expect(nothing.frontPage?.replace).toBeUndefined();
    // Nor does one of pictures alone, which may not all be there by the time it is imported.
    write(bare, 'index.html', '<html><head><title>Bare</title></head><body><img src="a.jpg" alt=""></body></html>');
    write(bare, 'a.jpg', JPEG);
    const pictures = planPostImport(business, await readStaticSite(bare, {}), '2026-12-07', { frontPage: 'replace' });
    expect(pictures.frontPage?.sections).toBeGreaterThan(0);
    expect(pictures.frontPage?.replaceable).toBeUndefined();
    // A locked section stays, so nothing of Home is replaced.
    const state = createStarterState('business', 'Riverside Bakery', false);
    const home = state.pages[state.site.homePageId];
    const lockedFirst = structuredClone(state);
    lockedFirst.pages[home.id].nodes[home.rootIds[0]].locked = true;
    const locked = selectPlan(planPostImport(lockedFirst, await readStaticSite(root, {}), '2026-12-07', { frontPage: 'replace' }), 'skip');
    expect(locked.frontPage?.replaceable).toBeUndefined();
    expect(locked.frontPage?.replace).toBeUndefined();
    expect(commit(lockedFirst, locked).pages[home.id].rootIds.slice(0, home.rootIds.length)).toEqual(home.rootIds);
  });

  it('keeps a folder’s own page at the folder’s address before a page file of the same name, and spells it as routes are', async () => {
    const root = mkdtempSync(join(scratch, 'clash-'));
    write(root, 'index.html', '<html><body><p>Home</p></body></html>');
    write(root, 'about.html', '<html><head><title>About file</title></head><body><p>File</p></body></html>');
    write(root, 'about/index.html', '<html><head><title>About folder</title></head><body><p>Folder</p></body></html>');
    write(root, 'Contact.html', '<html><head><title>Contact</title></head><body><p>Write</p></body></html>');
    const state = createStarterState('blank', 'Riverside Bakery', false);
    const plan = planPostImport(state, await readStaticSite(root, {}), '2026-12-07');
    const at = new Map(plan.pages.map((p) => [p.from, [p.route, p.redirectFrom ?? null]]));
    // `/about/` was the folder's page's: it stays there, and the file's own old address still leads to the file's page.
    expect(at.get('about/index.html')).toEqual(['/about/', null]);
    expect(at.get('about.html')).toEqual(['/about-2/', '/about.html']);
    // A file named with a capital is the page at its address as routes spell it, its old address kept as it was.
    expect(at.get('Contact.html')).toEqual(['/contact/', '/Contact.html']);
    // An old address with letters beyond ASCII and a space is kept as a browser asks for it, unescaped.
    write(root, 'Café Menu.html', '<html><body><p>Menu</p></body></html>');
    const again = planPostImport(state, await readStaticSite(root, {}), '2026-12-07');
    expect(again.pages.find((p) => p.from === 'Café Menu.html')).toMatchObject({
      oldPath: '/Café Menu.html',
      redirectFrom: '/Café Menu.html'
    });
    commit(state, again);
  });

  it('gives a starter’s page at a folder’s address to that folder’s page, not a page file made into the same address', async () => {
    const root = mkdtempSync(join(scratch, 'starter-'));
    write(root, 'index.html', '<p>Home</p>');
    write(root, 'about.html', '<html><head><title>About file</title></head><body><p>File</p></body></html>');
    write(root, 'about/index.html', '<html><head><title>About folder</title></head><body><p>Folder</p></body></html>');
    const state = createStarterState('business', 'Riverside Bakery', false);
    const starterAbout = Object.values(state.pages).find((p) => p.route === '/about/')!;
    expect(starterAbout).toBeDefined();
    const offered = planPostImport(state, await readStaticSite(root, {}), '2026-12-07');
    const offers = (offered.starterPages ?? []).filter((o) => o.route === '/about/');
    expect(offers.map((o) => o.title)).toEqual(['About folder']);
    const plan = selectPlan(
      planPostImport(state, await readStaticSite(root, {}), '2026-12-07', { replaceStarter: [offers[0].key] }),
      'skip'
    );
    const at = new Map(plan.pages.map((p) => [p.from, [p.route, p.redirectFrom ?? null]]));
    expect(at.get('about/index.html')).toEqual(['/about/', null]);
    expect(at.get('about.html')).toEqual(['/about-2/', '/about.html']);
    const after = commit(state, plan);
    expect(after.pages[starterAbout.id]).toMatchObject({ route: '/about/', title: 'About folder' });
  });

  it('brings the same pages again as the same pages, wherever they have moved', async () => {
    const root = bakery();
    const state = createStarterState('blank', 'Riverside Bakery', false);
    const first = commit(state, selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-07'), 'skip'));
    const again = selectPlan(planPostImport(first, await readStaticSite(root, {}), '2026-12-07'), 'skip');
    expect(again.pages.every((p) => p.existing)).toBe(true);
  });
});

describe('pictures that are links (#5976)', () => {
  const pageId = (root: string, rel: string) => importedPageId(`folder:${importedFolderId(realpathSync(root))}`, rel);
  /** Every picture of page `rel`'s galleries, in order, as the imported project has them. */
  const galleryItems = (state: ProjectState, root: string, rel: string) =>
    Object.values(state.pages[pageId(root, rel)].nodes).flatMap((n) =>
      n.kind === 'instance' && state.components[n.definitionId]?.componentId === 'media.gallery'
        ? ((n.props as { images?: Array<Record<string, unknown>> }).images ?? [])
        : []
    );
  function pottery(kiln: string): string {
    const root = mkdtempSync(join(scratch, 'pottery-'));
    write(root, 'index.html', '<html><head><title>Pottery</title></head><body><h1>Pottery classes</h1><p>Welcome.</p></body></html>');
    write(root, 'open-studio.html', '<html><head><title>Open studio</title></head><body><h1>Open studio</h1><p>Book.</p></body></html>');
    write(root, 'classes/kiln.html', `<html><head><title>Kiln</title></head><body><h1>Kiln</h1><p>Fire a pot.</p>${kiln}</body></html>`);
    write(root, 'media/kiln.jpg', JPEG);
    write(
      root,
      'classes/open-studio/open-studio.html',
      '<html><head><title>Other studio</title></head><body><h1>Other</h1><p>No.</p></body></html>'
    );
    write(root, 'booking.pdf', '%PDF-1.4');
    return root;
  }
  async function imported(kiln: string, state = createStarterState('blank', 'Pottery', false)) {
    const root = pottery(kiln);
    const source = await readStaticSite(root, {});
    const plan = selectPlan(planPostImport(state, source, '2026-12-14'), 'skip');
    const notes = plan.pages.find((p) => p.title === 'Kiln')!.notes.join('\n');
    const after = commit(state, plan);
    return { root, source, plan, notes, after, items: galleryItems(after, root, 'classes/kiln.html') };
  }
  const booking = '<a href="../open-studio.html">\n  <img src="../media/kiln.jpg" alt="Book an open studio session">\n</a>';

  it('keeps a linked picture’s link, to the imported page itself, and says nothing', async () => {
    const { root, items, notes, after } = await imported(booking);
    const target = pageId(root, 'open-studio.html');
    expect(items).toEqual([
      expect.objectContaining({
        image: expect.objectContaining({ alt: 'Book an open studio session' }),
        action: 'link',
        link: { type: 'page', target }
      })
    ]);
    expect(notes).toBe('');
    // By the page's ID, so it follows the page when it moves.
    expect(after.pages[target].route).toBe('/open-studio/');
  });

  it('keeps each showing of one picture its own link, wherever it was read from, and an unlinked one as it was', async () => {
    const { root, items, notes, plan, source } = await imported(
      `<ul><li><table><tr><td><figure><a href="../open-studio.html" target="_blank"><img src="../media/kiln.jpg" alt="Table"></a><figcaption>Booking</figcaption></figure></td></tr></table></li></ul>
<a href="gone.html"><img src="../media/kiln.jpg" alt="Gone"></a>
<img src="../media/kiln.jpg" alt="Plain">
<a href="/media/kiln.jpg"><img src="../media/kiln.jpg" alt="Itself"></a>
<a href="https://example.org/" rel="nofollow"><figure><img src="../media/kiln.jpg" alt="Friends"></figure></a>
<a href="../booking.pdf"><img src="../media/kiln.jpg" alt="Form"></a>`
    );
    const none = { type: 'none', target: '' };
    expect(items.map((i) => [(i.image as { alt: string }).alt, i.action, i.link])).toEqual([
      ['Table', 'link', { type: 'page', target: pageId(root, 'open-studio.html'), newTab: true }],
      ['Gone', 'image', none],
      ['Plain', 'image', none],
      ['Itself', 'image', none],
      ['Friends', 'link', { type: 'url', target: 'https://example.org/', rel: ['nofollow'] }],
      ['Form', 'link', { type: 'document', target: expect.stringMatching(/^a_site\d$/), open: true }]
    ]);
    expect(plan.media.filter((m) => !m.file)).toHaveLength(1);
    expect(notes).toContain('The link “gone.html” was taken off its picture: the folder has no page there.');
    expect(notes).toContain('A picture in its text was a link, and opens full size instead: where it went could not be kept.');
    expect(source.skipped.join('\n')).toContain('outside it (gone.html): its pictures are left without the link.');
    expect(notes).not.toContain('plain words');
    expect(notes).not.toContain('Kept the words');
  });

  it('keeps the words and the picture of one link both going there', async () => {
    const { root, items, after } = await imported(
      '<p>Come by. <a href="../open-studio.html"><img src="../media/kiln.jpg" alt="Kiln"> Book a session</a> or call.</p>'
    );
    const link = { type: 'page', target: pageId(root, 'open-studio.html') };
    expect(items).toEqual([expect.objectContaining({ action: 'link', link })]);
    expect(JSON.stringify(after.pages[pageId(root, 'classes/kiln.html')].nodes)).toContain(
      JSON.stringify({ text: 'Book a session', link })
    );
    expect(JSON.stringify(after.pages[pageId(root, 'classes/kiln.html')].nodes).split('"type":"page"')).toHaveLength(3);
  });

  it('reads the link and its picture from the page’s base address, as the import does', async () => {
    const root = pottery('');
    write(root, 'spring/map.jpg', JPEG);
    const page = (href: string) =>
      `<html><head><title>Kiln</title><base href="/spring/"></head><body><h1>Kiln</h1><p>Find us.</p><a href="${href}"><img src="map.jpg" alt="Map"></a></body></html>`;
    const linkOf = async (href: string) => {
      write(root, 'classes/kiln.html', page(href));
      const kiln = (await readStaticSite(root, {})).pages!.find((p) => p.title === 'Kiln')!;
      return kiln.body.filter((b) => b.type === 'image').map((b) => (b as { link?: unknown }).link);
    };
    expect(await linkOf('/spring/map.jpg')).toEqual([undefined]);
    // Another picture of the same name, which the import has no place for: said to be lost.
    expect(await linkOf('/map.jpg')).toEqual([null]);
  });

  it('says a picture’s file that can’t come in, and opens the picture instead', async () => {
    const { items, notes } = await imported('<a href="../gone.pdf"><img src="../media/kiln.jpg" alt="Form"></a>');
    expect(items.map((i) => i.action)).toEqual(['image']);
    expect(notes).toContain('A picture in its text was a link, and opens full size instead: where it went could not be kept.');
    expect(notes).toContain('gone.pdf');
  });

  /** A project whose gallery's pictures have `actions` for a click, the first its default, and go to `goes`. */
  function galleryWith(actions: string[], goes: LinkValue): ProjectState {
    const state = createStarterState('blank', 'Pottery', false);
    const def = catalogueComponent(state, 'media.gallery')!;
    const images = def.properties.images as ListProp;
    const action = {
      ...images.fields.action,
      options: actions.map((value) => ({ value, label: value })),
      default: actions[0]
    } as ListProp['fields'][string];
    const link = { ...images.fields.link, default: goes } as ListProp['fields'][string];
    state.components[def.id] = {
      ...def,
      properties: { ...def.properties, images: { ...images, fields: { ...images.fields, action, link } } }
    };
    return state;
  }

  it('keeps the link in a gallery whose pictures don’t open full size, and leaves a lost one going nowhere', async () => {
    // Its own pictures go to a page unless told otherwise: never one whose link was lost.
    const { root, items, notes } = await imported(
      `${booking}<a href="gone.html"><img src="../media/kiln.jpg" alt="Gone"></a>`,
      galleryWith(['link', 'none'], { type: 'url', target: 'https://example.com/contact/' })
    );
    expect(items.map((i) => i.link)).toEqual([
      { type: 'page', target: pageId(root, 'open-studio.html') },
      { type: 'none', target: '' }
    ]);
    expect(notes).toContain('A picture in its text was a link, and no longer is: where it went could not be kept.');
    const still = await imported(booking, galleryWith(['none', 'link'], { type: 'none', target: '' }));
    expect(still.items.map((i) => [i.action, i.link])).toEqual([
      ['link', { type: 'page', target: pageId(still.root, 'open-studio.html') }]
    ]);
  });

  it('says so when the site’s gallery has no links for its pictures', async () => {
    const state = createStarterState('blank', 'Pottery', false);
    const def = catalogueComponent(state, 'media.gallery')!;
    const images = def.properties.images as ListProp;
    const { link: _link, action: _action, ...fields } = images.fields;
    state.components[def.id] = { ...def, properties: { ...def.properties, images: { ...images, fields } } };
    const root = pottery(booking);
    const plan = planPostImport(state, await readStaticSite(root, {}), '2026-12-14');
    const kiln = plan.pages.find((p) => p.title === 'Kiln')!;
    expect(kiln.notes).toContain('A picture in its text was a link, and no longer is: the pictures of the site’s gallery can’t be links.');
    expect(JSON.stringify(kiln.sections)).not.toContain('"link"');
    // And where each went is named (#6167).
    expect(kiln.notes).toContain('The link “Open studio” was dropped from its picture.');
  });

  it('says a published page’s picture goes to a page that arrives as a draft, as its words would', async () => {
    const root = pottery(booking);
    const source = await readStaticSite(root, {});
    source.pages!.find((p) => p.from === 'open-studio.html')!.draft = true;
    const plan = planPostImport(createStarterState('blank', 'Pottery', false), source, '2026-12-14');
    const notes = plan.pages.find((p) => p.title === 'Kiln')!.notes.join('\n');
    expect(notes).toMatch(/Open studio.*draft/);
  });
});

describe('pictures inside a page’s tables (#5300)', () => {
  /** A team page laid out as old sites were: a table, each cell a photo over a name, one photo missing from the folder. */
  function teamSite(): string {
    const root = mkdtempSync(join(scratch, 'team-'));
    write(
      root,
      'index.html',
      `<html><head><title>Our team</title></head><body><h1>Our team</h1>
<table><tr><td><img src="images/ann.jpg" alt="Ann"><br>Ann, baker</td><td><img src="images/bob.jpg" alt="Bob"><br>Bob, owner</td></tr>
<tr><td><table><tr><td><img src="images/cat.jpg" alt="Cat"></td></tr></table></td><td><figure><img src="images/ann.jpg" alt="Ann again"><figcaption>Ann at work</figcaption></figure></td></tr></table>
<table><tr><td><img src="images/bob.jpg" alt="Bob alone"></td></tr></table>
<table><tr><td><a href="ann.html"><img src="images/ann.jpg" alt="Ann linked"></a><br>Ann</td><td>Bob<img src="images/cat.jpg" alt="Cat beside"><br>Cat</td></tr></table>
<p>Come and say hello.</p></body></html>`
    );
    write(root, 'images/ann.jpg', JPEG);
    write(root, 'images/cat.jpg', JPEG);
    return root;
  }

  it('reads each picture in a table as a picture after the table, its words kept in the table', async () => {
    const root = teamSite();
    const source = await readStaticSite(root, {});
    const [page] = source.pages!;
    const ann = source.media.find((m) => m.ref === 'images/ann.jpg')!;
    const bob = source.media.find((m) => m.ref === 'images/bob.jpg')!;
    const cat = source.media.find((m) => m.ref === 'images/cat.jpg')!;
    expect(ann).toMatchObject({ path: join(root, 'images', 'ann.jpg') });
    expect(bob).toMatchObject({ problem: 'it is not in the chosen folder' });
    expect(page.body.map((b) => b.type)).toEqual([
      'h2',
      'table',
      'image',
      'image',
      'image',
      'image',
      'image',
      'table',
      'image',
      'image',
      'p'
    ]);
    expect(page.body.filter((b) => b.type === 'image')).toEqual([
      { type: 'image', assetId: ann.key, alt: 'Ann' },
      { type: 'image', assetId: bob.key, alt: 'Bob' },
      { type: 'image', assetId: cat.key, alt: 'Cat' },
      { type: 'image', assetId: ann.key, alt: 'Ann again', caption: 'Ann at work' },
      // A table that held only a picture leaves the picture alone.
      { type: 'image', assetId: bob.key, alt: 'Bob alone' },
      // Its link to a page the folder lacks, said to be lost.
      { type: 'image', assetId: ann.key, alt: 'Ann linked', link: null },
      { type: 'image', assetId: cat.key, alt: 'Cat beside' }
    ]);
    // A caption goes with its picture, and the break under a photo with the photo: a row left with no words shows none.
    const table = page.body[1];
    expect(table.type === 'table' && table.rows.map((r) => r.map((c) => c.map((s) => s.text).join('')))).toEqual([
      ['Ann, baker', 'Bob, owner']
    ]);
    // A linked photo over a name leaves the name alone; a break after words still parts them from the words under it.
    const last = page.body[7];
    expect(last.type === 'table' && last.rows.map((r) => r.map((c) => c.map((s) => s.text).join('')))).toEqual([['Ann', 'Bob\nCat']]);
    // Each picture counted once, a nested table's too.
    expect(page.notes).toContain('7 pictures in its tables were moved out of them: a table holds words alone.');
  });

  it('brings a table’s pictures into Assets and onto the page, and names the one the folder lacks', async () => {
    const root = teamSite();
    const state = createStarterState('blank', 'Team', false);
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-07'), 'skip');
    expect(plan.media.map((m) => m.ref).sort()).toEqual(['images/ann.jpg', 'images/cat.jpg']);
    expect(plan.missing.map((m) => m.ref)).toContain('images/bob.jpg');
    // The review counts the two pictures found and names the one the folder lacks.
    const preview = postImportPreview('p1', plan);
    expect(preview).toMatchObject({ pictures: 2, missingCount: 1 });
    // Named for each place the page shows it, counted once.
    expect(preview.missing.map((m) => m.ref)).toEqual(['images/bob.jpg', 'images/bob.jpg']);
    expect(plan.pages[0].notes.join(' ')).not.toMatch(/the site’s design has no gallery/);
    // Each found picture comes into Assets and onto the page, after the table's words.
    const after = commit(state, plan);
    const assetIds = Object.keys(after.assets.assets);
    expect(assetIds).toHaveLength(2);
    const page = after.pages[importedPageId(`folder:${importedFolderId(realpathSync(root))}`, 'index.html')];
    const nodes = JSON.stringify(page.nodes);
    for (const id of assetIds) expect(nodes).toContain(`"${id}"`);
    expect(nodes.indexOf('Bob, owner')).toBeGreaterThan(-1);
    expect(nodes.indexOf('Bob, owner')).toBeLessThan(nodes.indexOf(`"${assetIds[0]}"`));
  });
});

describe('a page that asks search engines not to list it (#5969)', () => {
  function booking(): string {
    const root = mkdtempSync(join(scratch, 'booking-'));
    write(root, 'index.html', '<title>Workshop</title><main><p>Classes</p></main>');
    write(
      root,
      'classes.html',
      '<html><head><title>Classes</title><meta name="robots" content="index, follow"></head><body><p>Pottery</p></body></html>'
    );
    write(
      root,
      'thanks.html',
      '<html><head><title>Class booked</title><meta name="robots" content="noindex, follow"></head><body><p>See you there</p></body></html>'
    );
    return root;
  }

  it('comes in published and hidden from search engines, out of the sitemap, and says so', async () => {
    const root = booking();
    const state = createStarterState('blank', 'Workshop', false);
    const plan = planPostImport(state, await readStaticSite(root, {}), '2026-12-07');
    const listed = plan.pages.find((p) => p.from === 'classes.html')!;
    const hidden = plan.pages.find((p) => p.from === 'thanks.html')!;
    expect(listed.draft).toBe(false);
    expect(hidden.draft).toBe(false);
    const review = new Map(postImportPreview('r', plan).pages.map((p) => [p.from, p.notes]));
    expect(review.get('classes.html')).toEqual([]);
    expect(review.get('thanks.html')).toEqual([
      'It asked search engines not to list it, so Hide from search engines is on. It is still part of the website, not a draft.'
    ]);
    const next = commit(state, selectPlan(plan, 'skip'));
    const at = (route: string) => Object.values(next.pages).find((p) => p.route === route)!;
    expect(at('/thanks/').seo.noindex).toBe(true);
    expect(at('/thanks/').draft).toBeFalsy();
    expect(at('/classes/').seo.noindex).toBeFalsy();
    const sitemap = generateSitemap({ ...next, site: { ...next.site, baseUrl: 'https://bridge.example' } }) ?? '';
    expect(sitemap).toContain('https://bridge.example/classes/');
    expect(sitemap).not.toContain('/thanks/');
  });

  it('keeps the front page hidden when it takes the place of Home, and a saved setting when it asks for nothing', async () => {
    const root = booking();
    write(root, 'index.html', '<title>Workshop</title><meta name="robots" content="noindex"><main><p>Classes</p></main>');
    const state = createStarterState('business', 'Workshop', false);
    const plan = planPostImport(state, await readStaticSite(root, {}), '2026-12-07', { frontPage: 'replace' });
    expect(
      postImportPreview('r', plan)
        .pages.find((p) => p.from === 'index.html')
        ?.notes.join()
    ).toContain('Hide from search engines');
    const next = commit(state, selectPlan(plan, 'skip'));
    expect(next.pages[next.site.homePageId].seo.noindex).toBe(true);
    // Imported again: updating hides a page that now asks, and leaves hidden one that no longer does.
    write(root, 'thanks.html', '<title>Class booked</title><meta name="description" content="Booked."><main><p>See you soon</p></main>');
    write(root, 'classes.html', '<title>Classes</title><meta name="robots" content="noindex"><main><p>Full</p></main>');
    const later = planPostImport(next, await readStaticSite(root, {}), '2026-12-08');
    // Pages already here say nothing new, as skipping leaves them as they are.
    expect(
      postImportPreview('r', later)
        .pages.flatMap((p) => p.notes)
        .join()
    ).not.toContain('Hide from search engines');
    const again = commit(next, selectPlan(later, 'update'));
    const at = (route: string) => Object.values(again.pages).find((p) => p.route === route)!;
    expect(JSON.stringify(at('/thanks/').nodes)).toContain('See you soon');
    expect(at('/thanks/').seo.noindex).toBe(true);
    expect(at('/classes/').seo.noindex).toBe(true);
  });

  it.each(['</head><meta name="robots" content="noindex"><body>', '</head><body><meta name="robots" content="noindex">'])(
    'reads one outside the head (%s)',
    (middle) => {
      expect(pageParts(`<html><head><title>T</title>${middle}<p>Words</p></body></html>`).noindex).toBe(true);
    }
  );

  it.each([
    ['<meta name="ROBOTS" content="NoIndex">', true],
    ['<meta name="robots" content="none">', true],
    ['<meta name="robots" content="index, follow"><meta name="robots" content="noindex">', true],
    ['<meta name="robots" content="index, nofollow">', false],
    ['<meta name="robots" content="noimageindex">', false],
    ['<meta name="robots" content="nonetheless, noindexing">', false],
    ['<template><meta name="robots" content="noindex"></template>', false],
    ['<meta name="googlebot" content="noindex">', false],
    ['<!-- <meta name="robots" content="noindex"> -->', false],
    ['<script>const m = \'<meta name="robots" content="noindex">\';</script>', false]
  ])('reads %s', (meta, noindex) => {
    expect(pageParts(`<html><head><title>T</title>${meta}</head><body><p>Words</p></body></html>`).noindex).toBe(noindex);
  });
});

describe('a page’s heading and its browser title (#5977)', () => {
  const site = 'Bridge Pottery';
  const page = (title: string, main: string) => `<html><head><title>${title}</title></head><body><main>${main}</main></body></html>`;
  const VISIT = page(
    'Plan a visit | Bridge Pottery',
    '<h1>Plan a visit</h1><p>Train from town. Lift at the rear of the building.</p><h2>Studio hours</h2><p>Ten to four.</p>'
  );

  function folder(files: Record<string, string>): string {
    const root = mkdtempSync(join(scratch, 'pottery-'));
    for (const [rel, html] of Object.entries(files)) write(root, rel, html);
    return root;
  }
  type Options = Parameters<typeof planPostImport>[3];
  async function bring(state: ProjectState, root: string, options?: Options, existing: 'skip' | 'update' = 'skip') {
    return commit(state, selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-14', options), existing));
  }
  /** The headings a page shows, in order, each with its level where its section sets one. */
  const outline = (state: ProjectState, pageId: string) => {
    const p = state.pages[pageId];
    return p.rootIds.flatMap((id) => {
      const n = p.nodes[id];
      return n.kind === 'instance' && n.props.heading ? [n.props.heading] : [];
    });
  };
  const at = (state: ProjectState, route: string) => Object.values(state.pages).find((p) => p.route === route)!;
  const browserTitle = (state: ProjectState, route: string) => pageSharing(state, at(state, route)).title;
  const blank = (name = site) => createStarterState('blank', name, false);

  it('shows the page’s own heading once, and says the site’s name once in its browser title', async () => {
    const root = folder({ 'index.html': page(site, '<h1>Handmade bowls</h1><p>Hello.</p>'), 'visit/index.html': VISIT });
    const state = await bring(blank(), root, { frontPage: 'home' });
    const visit = at(state, '/visit/');
    expect(visit.title).toBe('Plan a visit');
    expect(outline(state, visit.id)).toEqual(['Plan a visit', 'Studio hours']);
    expect(visit.seo.title).toBeUndefined();
    expect(browserTitle(state, '/visit/')).toBe('Plan a visit · Bridge Pottery');
    const intro = visit.nodes[visit.rootIds[0]];
    expect(intro.kind === 'instance' && state.components[intro.definitionId].componentId).toBe('intro.page');
    expect(outline(state, state.site.homePageId)).toEqual(['Handmade bowls']);
    expect(browserTitle(state, '/')).toBe(site);
  });

  it.each([
    ['a title of its own', 'Kiln tours and directions | Bridge Pottery', 'Plan a visit', 'Plan a visit'],
    ['an unrelated phrase with a bar', 'Salt | Pepper', 'Salt', 'Salt'],
    ['a heading that says the site’s name', 'About Bridge Pottery', 'About Bridge Pottery', 'About Bridge Pottery'],
    ['a welcome on a page of its own', 'Welcome | Bridge Pottery', 'Visit', 'Visit']
  ])('keeps %s as the search title', async (_what, title, h1, name) => {
    const root = folder({ 'index.html': page(site, '<p>Hello.</p>'), 'visit.html': page(title, `<h1>${h1}</h1><p>Words.</p>`) });
    const state = await bring(blank(), root);
    expect(at(state, '/visit/')).toMatchObject({ title: name, seo: { title } });
    expect(browserTitle(state, '/visit/')).toBe(title);
    expect(outline(state, at(state, '/visit/').id)).toEqual([name]);
  });

  it('names a page without a heading by its browser title less the site’s name alone', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'visit.html': page('Plan a visit | Bridge Pottery', '<p>Words.</p>'),
      'salt.html': page('Salt | Pepper', '<p>Words.</p>')
    });
    const state = await bring(blank(), root);
    expect(at(state, '/visit/').title).toBe('Plan a visit');
    expect(browserTitle(state, '/visit/')).toBe('Plan a visit · Bridge Pottery');
    expect(at(state, '/salt/').title).toBe('Salt | Pepper');
    expect(browserTitle(state, '/salt/')).toBe('Salt | Pepper · Bridge Pottery');
    for (const route of ['/visit/', '/salt/']) expect(at(state, route).seo.title).toBeUndefined();
  });

  it('passes over a top heading that is only the site’s name, for the one after it', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'visit.html': page('Plan a visit | Bridge Pottery', '<h1>Bridge Pottery</h1><h1>Plan a visit</h1><p>Words.</p>'),
      'shop.html': page('The shop | Bridge Pottery', '<h1><a href="/">Bridge Pottery</a></h1><h2>The shop</h2><p>Words.</p>')
    });
    const state = await bring(blank(), root);
    expect(outline(state, at(state, '/visit/').id)).toEqual(['Plan a visit', 'Bridge Pottery']);
    expect(at(state, '/shop/').title).toBe('The shop');
    expect(browserTitle(state, '/shop/')).toBe('The shop · Bridge Pottery');
  });

  it('names a page without a browser title by its heading, the site’s name said once', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'about.html': page('', '<h1>About Bridge Pottery</h1><p>Words.</p>'),
      'shop.html': page('', '<h1>Bridge Pottery</h1>')
    });
    const state = await bring(blank(), root);
    expect(browserTitle(state, '/about/')).toBe('About Bridge Pottery');
    write(root, 'about.html', page('', '<h1>Who we are</h1><p>Words.</p>'));
    const again = await bring(state, root, undefined, 'update');
    expect(browserTitle(again, '/about/')).toBe('Who we are · Bridge Pottery');
    // A search title the author gave stays.
    const own = structuredClone(again);
    at(own, '/about/').seo.title = 'Who we are';
    write(root, 'about.html', page('', '<h1>Our people</h1><p>Words.</p>'));
    expect(browserTitle(await bring(own, root, undefined, 'update'), '/about/')).toBe('Who we are');
    expect(outline(state, at(state, '/shop/').id)).toEqual([site]);
    expect(browserTitle(state, '/shop/')).toBe(site);
  });

  it('keeps a Home browser title of its own', async () => {
    const root = folder({ 'index.html': page('Welcome | Bridge Pottery', '<h1>Handmade bowls</h1><p>Hello.</p>') });
    expect(browserTitle(await bring(blank(), root, { frontPage: 'home' }), '/')).toBe('Welcome | Bridge Pottery');
  });

  it('leaves the search title to the usual one again once the source’s says no more than it', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'visit.html': page('Kiln tours | Bridge Pottery', '<h1>Plan a visit</h1><p>Words.</p>')
    });
    const state = await bring(blank(), root);
    expect(browserTitle(state, '/visit/')).toBe('Kiln tours | Bridge Pottery');
    write(root, 'visit.html', VISIT);
    expect(browserTitle(await bring(state, root, undefined, 'update'), '/visit/')).toBe('Plan a visit · Bridge Pottery');
  });

  it('reads the other pages when one can’t be read', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'broken.html': page('', `<h1>${'<br>'.repeat(200_001)}</h1>`),
      'visit/index.html': VISIT
    });
    const pages = (await readStaticSite(root, {})).pages!;
    expect(pages.map((p) => [p.from, p.title, !!p.unread])).toEqual([
      ['index.html', site, false],
      ['broken.html', 'broken', true],
      ['visit/index.html', 'Plan a visit | Bridge Pottery', false]
    ]);
  });

  it('shows a heading longer than an introduction holds shortened there, and whole as words of the text', async () => {
    const root = folder({ 'index.html': page(site, '<p>Hello.</p>') });
    for (const [length, lifted] of [
      [2000, true],
      [2001, false]
    ] as const) {
      const long = 'word '.repeat(500).slice(0, length - 1) + 'x';
      write(root, 'visit.html', page('Visit', `<h1>${long}</h1><p>Words.</p>`));
      const state = await bring(blank(), root);
      const visit = at(state, '/visit/');
      expect(outline(state, visit.id)).toEqual([lifted ? long : visit.title]);
      expect(JSON.stringify(visit.nodes)).toContain(long);
    }
  });

  it('says when the heading it took was a link', async () => {
    const root = folder({
      'index.html': page(site, '<h1>Handmade bowls</h1><p>Hello.</p>'),
      'visit.html': page('Plan a visit', '<h1><a href="https://example.org/map">Plan a visit</a></h1><p>Words.</p>')
    });
    const plan = planPostImport(blank(), await readStaticSite(root, {}), '2026-12-14');
    expect(plan.pages[1].notes).toEqual(['Its heading lost its link: the page’s introduction holds words alone.']);
    expect(plan.pages[0].notes.join(' ')).not.toMatch(/heading/);
  });

  it('keeps the heading in the text where no introduction shows it: Home with sections of its own', async () => {
    const root = folder({ 'index.html': page(site, '<h1>Handmade bowls</h1><p>Hello.</p>') });
    const start = createStarterState('business', site, false);
    const before = outline(start, start.site.homePageId).length;
    const added = await bring(start, root, { frontPage: 'home' });
    expect(outline(added, added.site.homePageId).slice(before)).toEqual(['Handmade bowls']);
    // Updated, it is still there.
    write(root, 'index.html', page(site, '<h1>Handmade plates</h1><p>Hello.</p>'));
    const again = await bring(added, root, undefined, 'update');
    expect(outline(again, again.site.homePageId).slice(before)).toEqual(['Handmade plates']);
    write(root, 'index.html', page(site, '<h1>Handmade bowls</h1><p>Hello.</p>'));
    const replaced = await bring(start, root, { frontPage: 'replace' });
    expect(outline(replaced, replaced.site.homePageId)).toEqual(['Handmade bowls']);
  });

  it('shows a heading longer than a page’s title whole, once, through an update too', async () => {
    const long = 'How to reach the pottery by train, by bus or on foot along the river from the old bridge in town';
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'visit.html': page(`${long} | Bridge Pottery`, `<h1>${long}</h1><p>Words.</p>`)
    });
    const state = await bring(blank(), root);
    const visit = at(state, '/visit/');
    expect(visit.title).toMatch(/…$/);
    expect(outline(state, visit.id)).toEqual([long]);
    expect(visit.seo.title).toBe(`${long} | Bridge Pottery`);
    const longer = long.replace('old bridge', 'stone bridge');
    write(root, 'visit.html', page('Directions', `<h1>${longer}</h1><p>More words.</p>`));
    expect(outline(await bring(state, root, undefined, 'update'), visit.id)).toEqual([longer]);
    write(root, 'visit.html', VISIT);
    expect(outline(await bring(state, root, undefined, 'update'), visit.id)).toEqual(['Plan a visit', 'Studio hours']);
  });

  it('updates the introduction, leaving one the author reworded, and puts the heading in the text once it is gone', async () => {
    const root = folder({ 'index.html': page(site, '<p>Hello.</p>'), 'visit/index.html': VISIT });
    const state = await bring(blank(), root);
    const id = at(state, '/visit/').id;
    write(root, 'visit/index.html', VISIT.replace('<h1>Plan a visit', '<h1>Come by'));
    expect(outline(await bring(state, root, undefined, 'update'), id)).toEqual(['Come by', 'Studio hours']);
    write(root, 'visit/index.html', VISIT);
    const reworded = structuredClone(state);
    const intro = reworded.pages[id].nodes[reworded.pages[id].rootIds[0]];
    if (intro.kind === 'instance') intro.props.heading = 'Come and see us';
    expect(outline(await bring(reworded, root, undefined, 'update'), id)).toEqual(['Come and see us', 'Studio hours']);
    // One with no words shows no heading: the page's own is in its text.
    if (intro.kind === 'instance') intro.props.heading = '';
    expect(outline(await bring(reworded, root, undefined, 'update'), id)).toEqual(['Plan a visit', 'Studio hours']);
    const removed = applyOperations(state, [
      { type: 'node.remove', owner: { kind: 'page', id }, nodeId: state.pages[id].rootIds[0] } as EditOperation
    ]).state;
    expect(outline(await bring(removed, root, undefined, 'update'), id)).toEqual(['Plan a visit', 'Studio hours']);
  });

  it('takes out only the heading: one of the same words before it, its picture and the text around it stay in place', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'visit.html': page(
        'Plan a visit',
        '<p>Before.</p><h2>Plan a visit</h2><p>Between.</p><h1>Plan <img src="kiln.jpg" alt="Kiln"> <em>a</em><br> visit</h1><p>After.</p>'
      )
    });
    write(root, 'kiln.jpg', JPEG);
    const source = await readStaticSite(root, {});
    const visit = planPostImport(blank(), source, '2026-12-14').pages.find((p) => p.route === '/visit/')!;
    expect(visit.title).toBe('Plan a visit');
    expect(visit.sections.map(words)).toEqual([
      ['Before.'],
      ['Plan a visit', 'Between.'],
      [expect.stringMatching(/^\[m\d+\]$/)],
      ['After.']
    ]);
  });

  it('never takes a heading in a table or a list for the page’s', async () => {
    const root = folder({
      'index.html': page(site, '<p>Hello.</p>'),
      'visit.html': page(
        'Plan a visit',
        '<h2>Prices</h2><table><caption><table><caption>In</caption><tr><td>It</td></tr></table><h1>Rates</h1></caption><tr><td><h1>Cells</h1></td></tr></table><h1></h1><ul><li><h1>Listed</h1></li></ul><h1>Real</h1><p>After.</p>'
      )
    });
    const state = await bring(blank(), root);
    expect(at(state, '/visit/').title).toBe('Real');
    expect(outline(state, at(state, '/visit/').id)).toEqual(['Real', 'Prices', 'Rates']);
    const text = JSON.stringify(at(state, '/visit/').nodes);
    for (const kept of ['Rates', 'Cells', 'Listed']) expect(text).toContain(kept);
  });
});

describe('the language a page declares (#5980)', () => {
  const idOf = (root: string, rel: string) => importedPageId(`folder:${importedFolderId(realpathSync(root))}`, rel);
  const page = (html: string, heading: string, more = '') =>
    `<!DOCTYPE html>${html}<head><title>${heading}</title>${more}</head><body><h1>${heading}</h1><p>${heading}.</p></body></html>`;
  const alternates = '<link rel="alternate" hreflang="en-GB" href="/"><link rel="alternate" hreflang="es" href="/es/">';
  /** A pottery school's site: its home page in British English, its class information in Spanish too. */
  function school(home = '<html lang="en-GB">'): string {
    const root = mkdtempSync(join(scratch, 'school-'));
    write(root, 'index.html', page(home, 'Pottery classes', alternates).replace('</body>', '<a href="es/">Español</a></body>'));
    write(root, 'es/index.html', page('<html lang="es">', 'Talleres de cerámica', alternates));
    write(root, 'capitals.html', page('<html lang="EN">', 'Capitals'));
    write(root, 'none.html', page('<html>', 'No language'));
    write(root, 'empty.html', page('<html lang="  ">', 'Empty'));
    write(root, 'bad.html', page('<!-- <html lang="fr"> --><html lang="en_US">', 'Underscored'));
    write(root, 'commented.html', page('<!-- <html lang="fr"> --><HTML class=a lang=ar>', 'Unquoted'));
    return root;
  }
  const planned = async (root: string, state: ProjectState, frontPage?: 'home' | 'replace') =>
    selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-14', { frontPage }), 'skip');

  it('keeps a language that isn’t the site’s on its page, inherits otherwise, and links no translations', async () => {
    const root = school();
    const state = createStarterState('blank', 'Pottery', false);
    const plan = await planned(root, state, 'home');
    const after = commit(state, plan);
    const home = after.pages[after.site.homePageId];
    expect(home.language).toBe('en-GB');
    expect(after.pages[idOf(root, 'es/index.html')]).toMatchObject({ route: '/es/', language: 'es' });
    expect(after.pages[idOf(root, 'commented.html')].language).toBe('ar');
    for (const rel of ['capitals.html', 'none.html', 'empty.html', 'bad.html'])
      expect(after.pages[idOf(root, rel)].language, rel).toBeUndefined();
    expect(after.site.language).toBe(state.site.language);
    expect(Object.values(after.pages).filter((p) => p.translationGroup)).toEqual([]);
    // The one it couldn't keep is said, and only that one.
    const said = (from: string) => plan.pages.find((p) => p.from === from)!.notes.filter((n) => /language/i.test(n));
    expect(said('bad.html')).toEqual([expect.stringContaining('“en_US”')]);
    expect(said('es/index.html')).toEqual([]);
    expect(said('none.html')).toEqual([]);
    // In a British English site, the British page is in the site's language.
    const british = applyOperations(createStarterState('blank', 'Pottery', false), [{ type: 'site.update', language: 'en-gb' }]).state;
    expect((await planned(root, british)).pages.find((p) => p.from === 'index.html')!.language).toBeUndefined();
    // And the website declares it.
    expect(
      routeLanguages(after)
        .map(([, language]) => language)
        .sort()
    ).toEqual(['ar', 'en-GB', 'es']);
  });

  it('leaves the language Home has while it keeps its sections or translations, and says so', async () => {
    const root = school('<html lang="es">');
    const kept = createStarterState('business', 'Pottery', false);
    const added = await planned(root, kept, 'home');
    expect(commit(kept, added).pages[kept.site.homePageId].language).toBeUndefined();
    expect(added.pages.find((p) => p.from === 'index.html')!.notes).toContainEqual(expect.stringContaining('Page settings'));
    // Home linked to a Spanish version already: taking its language would make two of the set Spanish.
    const blank = createStarterState('blank', 'Pottery', false);
    const linked = applyOperations(blank, [
      { type: 'page.create', pageId: 'pg_es', title: 'Inicio', route: '/inicio/', language: 'es' },
      { type: 'page.update', pageId: 'pg_es', linkTranslationTo: blank.site.homePageId }
    ]).state;
    const after = commit(linked, await planned(root, linked, 'home'));
    expect(after.pages[linked.site.homePageId].language).toBeUndefined();
    expect(after.pages.pg_es.language).toBe('es');
    // As is a language Home was given.
    const catalan = applyOperations(blank, [{ type: 'page.update', pageId: blank.site.homePageId, language: 'ca' }]).state;
    expect(commit(catalan, await planned(root, catalan, 'home')).pages[blank.site.homePageId].language).toBe('ca');
  });

  it('takes the language when Home’s sections are replaced, and leaves an author’s choice when importing again', async () => {
    const root = school('<html lang="es">');
    const state = createStarterState('business', 'Pottery', false);
    const after = commit(state, await planned(root, state, 'replace'));
    expect(after.pages[state.site.homePageId].language).toBe('es');
    // The author takes the Spanish page to the site's language and makes another Catalan: updating leaves both.
    const changed = applyOperations(after, [
      { type: 'page.update', pageId: state.site.homePageId, language: 'gl' },
      { type: 'page.update', pageId: idOf(root, 'es/index.html'), language: '' },
      { type: 'page.update', pageId: idOf(root, 'commented.html'), language: 'ca' }
    ]).state;
    const again = selectPlan(planPostImport(changed, await readStaticSite(root, {}), '2026-12-14'), 'update');
    const updated = commit(changed, again);
    expect(updated.pages[state.site.homePageId].language).toBe('gl');
    expect(updated.pages[idOf(root, 'es/index.html')].language).toBeUndefined();
    expect(updated.pages[idOf(root, 'commented.html')].language).toBe('ca');
  });
});

describe('links to a page’s sections (#6265)', () => {
  /** The issue's one-page class schedule, with a second page linking into it and a wrapper's ID deeper down. */
  function classes(): string {
    const root = mkdtempSync(join(scratch, 'classes-'));
    write(
      root,
      'index.html',
      `<!doctype html><html lang="en"><head><title>Riverside classes</title><meta charset="utf-8"></head>
<body><main><h1>Riverside classes</h1><p>Read about the term or <a href="#booking">ask for a place</a>.</p>
<section id="booking"><h2>Ask for a place</h2><p>Write to the school office before Monday.</p></section>
<h2 id="doors">Getting here</h2><p>Use the side entrance.</p><a href="#doors">Read the directions</a>
<p>Or <a href="#nowhere">somewhere</a> and <a href="#fees">the fees</a>.</p>
<div id="fees"><div class="container"><h2>Fees</h2><p>Ten pounds a term.</p></div></div>
</main></body></html>`
    );
    write(
      root,
      'about.html',
      `<html><head><title>About</title></head><body><h1>About</h1><p>See <a href="index.html#doors">the way in</a>, <a href="/#booking">booking</a> and <a href="index.html#gone">a lost place</a>.</p></body></html>`
    );
    return root;
  }

  it('gives each section the ID its heading or the element around it had, and keeps the links to it (#6265)', async () => {
    const root = classes();
    const state = createStarterState('blank', 'Riverside classes', false);
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-14', { frontPage: 'home' }), 'skip');
    const after = commit(state, plan);
    const home = after.pages[after.site.homePageId];
    const anchors = Object.values(home.nodes).flatMap((n) => (n.anchor ? [n.anchor] : []));
    expect(anchors).toEqual(expect.arrayContaining(['booking', 'doors', 'fees']));
    const bodyOf = (pageId: string) =>
      after.pages[pageId].rootIds.flatMap((id) => {
        const n = after.pages[pageId].nodes[id];
        return n.kind === 'instance' && Array.isArray(n.props.body) ? (n.props.body as RichText) : [];
      });
    const links = (pageId: string) => linksOf(bodyOf(pageId)).map(([, l]) => l);
    // Its own sections, by their anchors on the page itself; one it has no section for goes to its top, said so.
    expect(links(home.id)).toEqual([
      { type: 'anchor', target: 'booking' },
      { type: 'anchor', target: 'doors' },
      { type: 'page', target: home.id },
      { type: 'anchor', target: 'fees' }
    ]);
    const realRoot = realpathSync(root);
    const aboutId = importedPageId(`folder:${importedFolderId(realRoot)}`, 'about.html');
    expect(links(aboutId)).toEqual([
      { type: 'page', target: home.id, anchor: 'doors' },
      { type: 'page', target: home.id, anchor: 'booking' },
      { type: 'page', target: home.id }
    ]);
    expect(plan.pages.find((p) => p.from === 'index.html')?.notes).toContain(
      'The link “#nowhere” opens its page at the top: an imported page has no section “#nowhere” to go to.'
    );
    expect(plan.pages.find((p) => p.from === 'about.html')?.notes).toContain(
      'The link “index.html#gone” opens its page at the top: an imported page has no section “#gone” to go to.'
    );
    // Nothing is left for project health, and the website builds with them.
    expect(validateState(after).filter((d) => d.code === 'LINK_SECTION_MISSING')).toEqual([]);
    const page = [...generateProject(after)].find(([f]) => f === 'src/routes/+page.svelte')?.[1] ?? '';
    for (const id of ['booking', 'doors', 'fees']) {
      expect(page).toContain(`so_id={"${id}"}`);
      expect(page).toContain(`"href":"#${id}"`);
    }
  });

  it('keeps the links to the sections a page already has when the same folder comes in again (#6265)', async () => {
    const root = classes();
    const state = createStarterState('blank', 'Riverside classes', false);
    const first = commit(
      state,
      selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-14', { frontPage: 'home' }), 'skip')
    );
    const homeId = first.site.homePageId;
    const aboutId = importedPageId(`folder:${importedFolderId(realpathSync(root))}`, 'about.html');
    for (const choice of ['update', 'skip'] as const) {
      // A page added beside them links to their sections too.
      write(root, 'visit.html', `<html><body><h1>Visit</h1><p>Find <a href="index.html#doors">the door</a>.</p></body></html>`);
      const plan = selectPlan(planPostImport(first, await readStaticSite(root, {}), '2026-12-15', { frontPage: 'home' }), choice);
      const after = commit(first, plan);
      const anchors = Object.values(after.pages[homeId].nodes).flatMap((n) => (n.anchor ? [n.anchor] : []));
      expect(anchors).toEqual(expect.arrayContaining(['booking', 'doors', 'fees']));
      const linksIn = (pageId: string) =>
        after.pages[pageId].rootIds.flatMap((id) => {
          const n = after.pages[pageId].nodes[id];
          return n.kind === 'instance' && Array.isArray(n.props.body) ? linksOf(n.props.body as RichText).map(([, l]) => l) : [];
        });
      if (choice === 'update') {
        expect(linksIn(homeId)).toEqual([
          { type: 'anchor', target: 'booking' },
          { type: 'anchor', target: 'doors' },
          { type: 'page', target: homeId },
          { type: 'anchor', target: 'fees' }
        ]);
        expect(linksIn(aboutId)).toEqual([
          { type: 'page', target: homeId, anchor: 'doors' },
          { type: 'page', target: homeId, anchor: 'booking' },
          { type: 'page', target: homeId }
        ]);
      }
      const visit = Object.values(after.pages).find((p) => p.route === '/visit/')!;
      expect(linksIn(visit.id)).toEqual([{ type: 'page', target: homeId, anchor: 'doors' }]);
      expect(validateState(after).filter((d) => d.code === 'LINK_SECTION_MISSING')).toEqual([]);
    }
  });

  it('keeps a link to the page’s main content as it was, and leaves out one to a page its base address lacks (#6265)', async () => {
    const root = mkdtempSync(join(scratch, 'classes-'));
    write(root, 'index.html', `<html><body><h1>Classes</h1><p><a href="#main">Skip ahead</a>.</p><h2 id="map">Map</h2></body></html>`);
    write(
      root,
      'sub/page.html',
      `<html><head><base href="gone.html"></head><body><h1>Sub</h1><p><a href="#map">The map</a>.</p></body></html>`
    );
    const source = await readStaticSite(root, {});
    const [home, sub] = ['index.html', 'sub/page.html'].map((rel) => source.pages!.find((p) => p.from === rel)!);
    expect(linksOf(home.body)).toEqual([['Skip ahead', { type: 'anchor', target: 'main' }]]);
    expect(linksOf(sub.body)).toEqual([]);
    expect(sub.notes.join(' ')).toContain('“#map”');
  });
});
